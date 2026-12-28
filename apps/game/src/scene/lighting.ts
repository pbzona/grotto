import * as THREE from "three/webgpu";
import { N } from "../model/world.ts";

interface KeyRaw { h: number; sun: string; sunI: number; sky: string; ground: string; hemiI: number; top: string; horizon: string; fog: string; night: number }
interface Key { h: number; sun: THREE.Color; sunI: number; sky: THREE.Color; ground: THREE.Color; hemiI: number; top: THREE.Color; horizon: THREE.Color; fog: THREE.Color; night: number }
// golden sun against deep teal shadows; warm lamps against a cool teal night
const NIGHT = { sun: "#91b1e0", sunI: 0.68, sky: "#315b74", ground: "#141f30", hemiI: 0.68, top: "#081529", horizon: "#194054", fog: "#122c40", night: 1 };
const RAW_KEYS: KeyRaw[] = [
  { h: 0, ...NIGHT },
  { h: 4.8, ...NIGHT },
  { h: 5.6, sun: "#da92a0", sunI: 0.72, sky: "#646b95", ground: "#34283a", hemiI: 0.8, top: "#304773", horizon: "#d58987", fog: "#80617a", night: 0.8 },
  { h: 6.2, sun: "#ffa05c", sunI: 1.75, sky: "#829fc4", ground: "#5a4436", hemiI: 1.02, top: "#4f7fb0", horizon: "#ffb47c", fog: "#e8b894", night: 0.4 },
  { h: 8.5, sun: "#ffe0b3", sunI: 2.7, sky: "#a9d2ec", ground: "#9a7f62", hemiI: 1.28, top: "#4d9bd2", horizon: "#f2dcb8", fog: "#dfe3d8", night: 0 },
  { h: 13, sun: "#fff1d9", sunI: 3.0, sky: "#b3daf0", ground: "#a08567", hemiI: 1.34, top: "#3f93cf", horizon: "#e9e4d2", fog: "#dde6e4", night: 0 },
  { h: 16.5, sun: "#ffcc8c", sunI: 2.9, sky: "#a1c7e2", ground: "#a4805f", hemiI: 1.24, top: "#4a8fc6", horizon: "#ffd29a", fog: "#ecd8b8", night: 0 },
  { h: 18.6, sun: "#ff944b", sunI: 2.1, sky: "#898eb6", ground: "#6a4533", hemiI: 1.04, top: "#4e6aa0", horizon: "#ffa165", fog: "#e7a67e", night: 0.35 },
  { h: 19.8, sun: "#c7768a", sunI: 0.7, sky: "#4f5a8a", ground: "#2a2230", hemiI: 0.7, top: "#223a66", horizon: "#b8707a", fog: "#5c4c64", night: 0.85 },
  { h: 21, ...NIGHT },
  { h: 24, ...NIGHT },
];
const KEYS: Key[] = RAW_KEYS.map(k => ({
  ...k,
  sun: new THREE.Color(k.sun), sky: new THREE.Color(k.sky), ground: new THREE.Color(k.ground),
  top: new THREE.Color(k.top), horizon: new THREE.Color(k.horizon), fog: new THREE.Color(k.fog),
}));
const moon = new THREE.Vector3(-0.3, 0.8, 0.55).normalize();

export interface Sky { sun: THREE.Color; sunI: number; sky: THREE.Color; ground: THREE.Color; hemiI: number; top: THREE.Color; horizon: THREE.Color; fog: THREE.Color; night: number; dir: THREE.Vector3 }
export function skyAt(hour: number, out?: Sky): Sky {
  const o = out ?? { sun: new THREE.Color(), sunI: 0, sky: new THREE.Color(), ground: new THREE.Color(), hemiI: 0, top: new THREE.Color(), horizon: new THREE.Color(), fog: new THREE.Color(), night: 0, dir: new THREE.Vector3() };
  const h = ((hour % 24) + 24) % 24;
  let i = 0; while (i < KEYS.length - 2 && KEYS[i + 1].h <= h) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = THREE.MathUtils.smoothstep(h, a.h, b.h);
  o.sun.copy(a.sun).lerp(b.sun, t); o.sky.copy(a.sky).lerp(b.sky, t); o.ground.copy(a.ground).lerp(b.ground, t);
  o.top.copy(a.top).lerp(b.top, t); o.horizon.copy(a.horizon).lerp(b.horizon, t); o.fog.copy(a.fog).lerp(b.fog, t);
  o.sunI = a.sunI + (b.sunI - a.sunI) * t; o.hemiI = a.hemiI + (b.hemiI - a.hemiI) * t; o.night = a.night + (b.night - a.night) * t;
  // Ease the single shadow caster between the low sun and high southern moon.
  const ang = Math.PI * THREE.MathUtils.clamp((h - 6) / 13, 0, 1);
  const daylight = THREE.MathUtils.smoothstep(h, 4.8, 6) * (1 - THREE.MathUtils.smoothstep(h, 19, 21));
  o.dir.set(Math.cos(ang) * 0.85, Math.max(0.12, Math.sin(ang)) * 0.9, 0.45).normalize();
  o.dir.lerp(moon, 1 - daylight).normalize();
  return o;
}
export function formatHour(h: number) {
  const hh = Math.floor(((h % 24) + 24) % 24), mm = Math.floor((h - Math.floor(h)) * 60);
  const ap = hh < 12 ? "am" : "pm"; const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${mm.toString().padStart(2, "0")} ${ap}`;
}

/** CPU-rasterised warm glow of every lamp and lit window, sampled by the shaders at night. */
export class LightMap {
  static RES = 3; // texels per unit
  size = N * LightMap.RES;
  data = new Uint8Array(this.size * this.size * 4);
  private accum = new Float32Array(this.size * this.size);
  texture: THREE.DataTexture;
  constructor() {
    this.texture = new THREE.DataTexture(this.data, this.size, this.size, THREE.RGBAFormat);
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
  }
  update(lights: { x: number; z: number; r: number; i: number }[]) {
    const S = this.size, R = LightMap.RES, f = this.accum;
    f.fill(0);
    for (const l of lights) {
      const rr = l.r * R, rr2 = rr * rr, lx = l.x * R, lz = l.z * R;
      const i0 = Math.max(0, Math.floor(lx - rr)), i1 = Math.min(S - 1, Math.ceil(lx + rr));
      const j0 = Math.max(0, Math.floor(lz - rr)), j1 = Math.min(S - 1, Math.ceil(lz + rr));
      for (let j = j0; j <= j1; j++) {
        const dz = j + 0.5 - lz, dz2 = dz * dz;
        for (let i = i0; i <= i1; i++) {
          const dx = i + 0.5 - lx, d2 = dx * dx + dz2;
          if (d2 >= rr2) continue;
          const d = Math.sqrt(d2) / rr;
          // Broaden the pool across the deck without extending its radius or clipping overlaps.
          const glow = Math.min(1, l.i * (1 - d) ** 2 * (1 + d));
          const k = j * S + i;
          f[k] += glow * (1 - f[k]);
        }
      }
    }
    for (let k = 0; k < S * S; k++) { const v = Math.min(1, f[k]); this.data[k * 4] = Math.round(v * 255); this.data[k * 4 + 3] = 255; }
    this.texture.needsUpdate = true;
  }
}
