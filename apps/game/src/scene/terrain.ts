import * as THREE from "three/webgpu";
import { housePoint, N, WATER_Y, fbm, BASE_Y, levelY, type World } from "../model/world.ts";
import { hullDims, isShop, SHOP_DIMS } from "../model/shop-rules.ts";
import { PALETTES } from "../model/house-model.ts";
import { BOAT_DIMS } from "../geometry/boats.ts";

export const RES = 4;              // mesh subdivisions per cell
export const GRID = N * RES + 1;   // vertices per side
const SKIRT_BOTTOM = BASE_Y - 1.2;

const REFL_RES = 2, REFL_SIZE = N * REFL_RES;

/** Static reflection colour is baked only on structure edits; the wake moves via a uniform. */
export class WaterMap extends THREE.DataTexture {
  // Sloop xz, then forward vector scaled by wake strength.
  readonly wake = new THREE.Vector4(0, 0, 0, 0);
  readonly reflectionData = new Uint8Array(REFL_SIZE * REFL_SIZE * 4);
  readonly reflections = new THREE.DataTexture(this.reflectionData, REFL_SIZE, REFL_SIZE);

  constructor(data: Uint8Array) {
    super(data, GRID, GRID, THREE.RGBAFormat);
    this.magFilter = this.minFilter = THREE.LinearFilter;
    this.reflections.magFilter = this.reflections.minFilter = THREE.LinearFilter;
  }
}


/** Terrain mesh + the data textures the shaders read (paint weights, water depth / foam). */
export class Terrain {
  mesh: THREE.Mesh;
  skirt: THREE.Mesh;
  seabed: THREE.Mesh;
  paintTex: THREE.DataTexture;
  /** r = depth below the water line (0..4 units), g = foam from things standing in the water */
  waterTex: WaterMap;
  private waterData: Uint8Array;
  private geo = new THREE.BufferGeometry();
  /** per vertex: 0 plain, 1 cut away over a grotto shell, 2 carved mouth, 3 restored ground over a vault */
  private kind = new Uint8Array(GRID * GRID);
  private plainIndex: THREE.Uint32BufferAttribute | null = null;
  private hasCustomIndex = false;
  private skirtHeights: Float32Array | null = null;
  private reflA = new THREE.Color();
  private reflB = new THREE.Color();
  private woodColor = new THREE.Color("#815437");
  private shopWarmColor = new THREE.Color("#edac72");
  private shopWoodColor = new THREE.Color("#ac7455");
  reflectionsEnabled = true;
  private reflectionsDirty = true;
  private world: World;

  constructor(world: World, mat?: THREE.Material, cliffMat?: THREE.Material) {
    this.world = world;
    const pos = new Float32Array(GRID * GRID * 3);
    this.geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.receiveShadow = true; this.mesh.castShadow = true;
    this.skirt = new THREE.Mesh(new THREE.BufferGeometry(), cliffMat ?? mat);
    this.skirt.receiveShadow = true;
    this.seabed = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.seabed.receiveShadow = true;
    this.seabed.visible = false;

    this.paintTex = new THREE.DataTexture(world.paint, N, N, THREE.RGBAFormat);
    this.paintTex.magFilter = this.paintTex.minFilter = THREE.LinearFilter;
    this.waterData = new Uint8Array(GRID * GRID * 4);
    this.waterTex = new WaterMap(this.waterData);
    this.rebuild();
  }

  setMaterial(mat: THREE.Material) {
    this.mesh.material = mat;
    this.skirt.material = mat;
    this.seabed.material = mat;
  }

  setReflections(on: boolean) {
    this.reflectionsEnabled = on;
    if (on && this.reflectionsDirty) this.bakeReflections();
  }

  rebuild() {
    const w = this.world;
    const pos = this.geo.getAttribute("position") as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const e = 0.18, E = 0.75;
    const kind = this.kind;
    const hasVaults = w.vaults.length > 0;
    if (hasVaults) {
      for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
        const x = i / RES, z = j / RES, k = j * GRID + i;
        const sf = this.surface(x, z);
        kind[k] = sf.kind;
        if (sf.kind) { arr[k * 3] = x; arr[k * 3 + 1] = sf.y; arr[k * 3 + 2] = z; }
      }
    } else kind.fill(0);
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const x = i / RES, z = j / RES;
      const k0 = j * GRID + i;
      if (hasVaults && kind[k0]) {
        // restored ground right behind the mouth lines up with the rock brow instead of sloping into the opening
        if (kind[k0] === 3 && this.besideMouth(i, j)) this.toBrow(arr, k0, x, z);
        const depth = Math.max(0, WATER_Y - w.height(x, z));
        this.waterData[k0 * 4] = Math.min(255, Math.round(depth / 4 * 255)); this.waterData[k0 * 4 + 3] = 255;
        continue;
      }
      const natural = w.uncutHeight(x, z), surface = w.applyPathCuts(x, z, natural);
      let y = surface, px = x, pz = z;
      // Only weather natural cliffs. A new path wall must not introduce jitter into its shelf or neighbours.
      if (surface === natural && i > 0 && j > 0 && i < GRID - 1 && j < GRID - 1) {
        const gx = w.uncutHeight(x + e, z) - w.uncutHeight(x - e, z), gz = w.uncutHeight(x, z + e) - w.uncutHeight(x, z - e);
        const g = Math.hypot(gx, gz) / (2 * e);
        if (g > 0.9) {
          // only real cliffs get rocky jitter: measure the slope over a wider span so single terrace steps stay crisp
          const G = Math.hypot(w.uncutHeight(x + E, z) - w.uncutHeight(x - E, z), w.uncutHeight(x, z + E) - w.uncutHeight(x, z - E)) / (2 * E);
          if (G > 1.1) {
            const s = Math.min(1, (g - 0.9) / 2.5) * Math.min(1, (G - 1.1) / 1.2);
            const n1 = fbm(x * 1.7 + y * 0.9, z * 1.7 - y * 0.6) - 0.5, n2 = fbm(z * 1.9 + 40, x * 1.9 + y) - 0.5;
            px += n1 * 0.34 * s; pz += n2 * 0.34 * s;
            y += (fbm(x * 3.1, z * 3.1 + y) - 0.5) * 0.25 * s;
          }
        }
      }
      arr[k0 * 3] = px; arr[k0 * 3 + 1] = y; arr[k0 * 3 + 2] = pz;
      const depth = Math.max(0, WATER_Y - surface);
      this.waterData[k0 * 4] = Math.min(255, Math.round(depth / 4 * 255));
      this.waterData[k0 * 4 + 3] = 255;
    }
    pos.needsUpdate = true;
    this.updateIndices(hasVaults, arr);
    this.geo.computeVertexNormals();
    this.geo.computeBoundingSphere(); this.geo.computeBoundingBox();
    this.waterTex.needsUpdate = true;
    this.buildSkirt();
  }

  surface(x: number, z: number) { return this.world.visibleSurface(x, z); }
  private shown(x: number, z: number) { return this.world.visibleHeight(x, z); }
  private besideMouth(i: number, j: number) {
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = i + a, jj = j + b;
      if (ii >= 0 && jj >= 0 && ii < GRID && jj < GRID && this.kind[jj * GRID + ii] === 2) return true;
    }
    return false;
  }
  private toBrow(arr: Float32Array, k: number, x: number, z: number) {
    for (const v of this.world.vaults) {
      const dx = x - v.x, dz = z - v.z, lx = dx * v.c + dz * v.s, lz = -dx * v.s + dz * v.c;
      if (lz > 0.5 || lz < -1 || Math.abs(lx) > v.g.a + v.g.T + 1) continue;
      const bz = -0.08, wx = v.x + lx * v.c - bz * v.s, wz = v.z + lx * v.s + bz * v.c;
      arr[k * 3] = wx; arr[k * 3 + 2] = wz;
      arr[k * 3 + 1] = this.world.applyPathCuts(wx, wz, Math.max(arr[k * 3 + 1], this.world.height(wx, wz, true)));
      return;
    }
  }
  private buildPlainIndex() {
    if (this.plainIndex) return this.plainIndex;
    const raw = new Uint32Array((GRID - 1) * (GRID - 1) * 6);
    let n = 0;
    for (let j = 0; j < GRID - 1; j++) for (let i = 0; i < GRID - 1; i++) {
      const a = j * GRID + i, b = a + 1, c = a + GRID, d = c + 1;
      if ((i + j) & 1) { raw[n++] = a; raw[n++] = c; raw[n++] = b; raw[n++] = b; raw[n++] = c; raw[n++] = d; }
      else { raw[n++] = a; raw[n++] = c; raw[n++] = d; raw[n++] = a; raw[n++] = d; raw[n++] = b; }
    }
    return this.plainIndex = new THREE.Uint32BufferAttribute(raw, 1);
  }
  private updateIndices(hasVaults: boolean, arr: Float32Array) {
    if (!hasVaults) {
      if (this.hasCustomIndex || !this.geo.getIndex()) {
        this.geo.setIndex(this.buildPlainIndex());
        this.hasCustomIndex = false;
      }
      if (this.seabed.visible) {
        this.seabed.geometry.dispose();
        this.seabed.geometry = new THREE.BufferGeometry();
        this.seabed.visible = false;
      }
      return;
    }
    const kind = this.kind, raw = new Uint32Array((GRID - 1) * (GRID - 1) * 6);
    let n = 0;
    const bedPos: number[] = [], bedIdx: number[] = [];
    const bedY = levelY(2) - 0.05;
    const back = (p: number, q: number, r: number) => {
      const base = bedPos.length / 3;
      bedPos.push(arr[p * 3], bedY, arr[p * 3 + 2], arr[q * 3], bedY, arr[q * 3 + 2], arr[r * 3], bedY, arr[r * 3 + 2]);
      bedIdx.push(base, base + 1, base + 2);
    };
    const emit = (p: number, q: number, r: number) => {
      const yp = arr[p * 3 + 1], yq = arr[q * 3 + 1], yr = arr[r * 3 + 1];
      // Keep the seabed beneath the cave floor. Omitting these triangles exposes a hole through clear water.
      let ok = yp < WATER_Y - 0.03 && yq < WATER_Y - 0.03 && yr < WATER_Y - 0.03;
      if (!ok) {
        const a = kind[p], b = kind[q], c = kind[r];
        if (a !== 1 && b !== 1 && c !== 1) {
          const has2 = a === 2 || b === 2 || c === 2, has3 = a === 3 || b === 3 || c === 3;
          ok = !(has2 && has3);
        }
      }
      if (ok) { raw[n++] = p; raw[n++] = q; raw[n++] = r; }
      else if (yp < WATER_Y || yq < WATER_Y || yr < WATER_Y) back(p, q, r);
    };
    for (let j = 0; j < GRID - 1; j++) for (let i = 0; i < GRID - 1; i++) {
      const a = j * GRID + i, b = a + 1, c = a + GRID, d = c + 1;
      if ((i + j) & 1) { emit(a, c, b); emit(b, c, d); }
      else { emit(a, c, d); emit(a, d, b); }
    }
    this.geo.setIndex(new THREE.Uint32BufferAttribute(raw.subarray(0, n), 1));
    this.hasCustomIndex = true;
    const bed = new THREE.BufferGeometry();
    if (bedIdx.length) {
      bed.setAttribute("position", new THREE.Float32BufferAttribute(bedPos, 3));
      bed.setIndex(bedIdx);
      bed.computeVertexNormals(); bed.computeBoundingSphere();
    }
    this.seabed.geometry.dispose(); this.seabed.geometry = bed;
    this.seabed.visible = bedIdx.length > 0;
  }

  updatePaint() { this.paintTex.needsUpdate = true; }

  /** Foam rings where posts, hulls and stilts meet the water. */
  setFoam(points: { x: number; z: number; r: number }[]) {
    const d = this.waterData;
    for (let k = 0; k < GRID * GRID; k++) d[k * 4 + 1] = 0;
    for (const p of points) {
      const R = p.r + 0.3;
      const i0 = Math.max(0, Math.floor((p.x - R) * RES)), i1 = Math.min(GRID - 1, Math.ceil((p.x + R) * RES));
      const j0 = Math.max(0, Math.floor((p.z - R) * RES)), j1 = Math.min(GRID - 1, Math.ceil((p.z + R) * RES));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const dd = Math.hypot(i / RES - p.x, j / RES - p.z);
        const f = Math.max(0, 1 - Math.max(0, dd - p.r) / 0.3) * 0.8;
        const k = (j * GRID + i) * 4 + 1;
        d[k] = Math.max(d[k], Math.round(f * 255));
      }
    }
    this.waterTex.needsUpdate = true;
    if (this.reflectionsEnabled) this.bakeReflections();
    else this.reflectionsDirty = true;
  }

  /** Premultiplied linear colour footprints. Two rippled samples in the shader stretch them toward the camera. */
  private bakeReflections() {
    this.reflectionsDirty = false;
    const map = this.waterTex.reflections, pixels = this.waterTex.reflectionData, w = this.world;
    pixels.fill(0);
    const stamp = (x: number, z: number, angle: number, width: number, depth: number, color: THREE.Color, strength: number) => {
      const c = Math.cos(angle), s = Math.sin(angle), r = Math.hypot(width, depth) / 2;
      const i0 = Math.max(0, Math.floor((x - r) * REFL_RES)), i1 = Math.min(REFL_SIZE, Math.ceil((x + r) * REFL_RES));
      const j0 = Math.max(0, Math.floor((z - r) * REFL_RES)), j1 = Math.min(REFL_SIZE, Math.ceil((z + r) * REFL_RES));
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        const dx = (i + 0.5) / REFL_RES - x, dz = (j + 0.5) / REFL_RES - z;
        if (Math.abs(dx * c + dz * s) > width / 2 || Math.abs(dz * c - dx * s) > depth / 2) continue;
        const k = (j * REFL_SIZE + i) * 4;
        pixels[k] = color.r * strength; pixels[k + 1] = color.g * strength;
        pixels[k + 2] = color.b * strength; pixels[k + 3] = strength;
      }
    };
    const wood = this.woodColor;
    for (const e of w.edges.values()) {
      if (e.style === "path") continue;
      const a = w.nodes.get(e.a), b = w.nodes.get(e.b);
      if (!a || !b) continue;
      const dx = b.x - a.x, dz = b.z - a.z;
      stamp((a.x + b.x) / 2, (a.z + b.z) / 2, Math.atan2(dz, dx), Math.hypot(dx, dz), e.width, wood, 130);
    }
    for (const p of w.props.values()) {
      if (isShop(p.type)) {
        const { w, d } = SHOP_DIMS[p.type];
        stamp(p.x, p.z, p.rot, w, d, p.type === "boatyard" || p.type === "storehouse" || p.type === "netYard" ? this.shopWoodColor : this.shopWarmColor, 210);
      } else if (p.type === "hull") {
        const { len, wid } = hullDims(p);
        stamp(p.x, p.z, p.rot, wid, len, wood, 235);
      } else if (p.type === "sloop" || p.type === "rowboat") {
        stamp(p.x, p.z, p.rot, 0.9, BOAT_DIMS[p.type].len, wood, 175);
      }
    }
    for (const h of w.houses.values()) {
      const palette = PALETTES[h.palette % PALETTES.length];
      const tint = this.reflA.set(palette.wall).lerp(this.reflB.set(palette.roof), 0.32);
      for (const v of h.volumes) {
        const q = housePoint(h, (v.x0 + v.x1) / 2, (v.z0 + v.z1) / 2);
        stamp(q.x, q.z, h.frame?.rot ?? 0, v.x1 - v.x0, v.z1 - v.z0, tint, 255);
      }
    }
    map.needsUpdate = true;
  }

  /** The cove's outer walls: sandstone dropping to the seabed. */
  private buildSkirt() {
    const w = this.world;
    const L = N * RES, total = 4 * L;
    const rim = new Float32Array(total);
    let same = this.skirtHeights !== null;
    for (let e = 0; e < total; e++) {
      const u = e % L / RES;
      const x = e < L ? u : e < 2 * L ? N : e < 3 * L ? N - u : 0;
      const z = e < L ? 0 : e < 2 * L ? u : e < 3 * L ? N : N - u;
      const y = w.height(Math.min(N - 1e-3, Math.max(1e-3, x)), Math.min(N - 1e-3, Math.max(1e-3, z)));
      rim[e] = y;
      if (same && this.skirtHeights![e] !== y) same = false;
    }
    if (same) return;
    this.skirtHeights = rim;
    // Keep the editable rim fixed. Flare the lower rock out in two irregular steps,
    // sharing corner positions so even a raised map corner has no cracks.
    const pos: number[] = [], idx: number[] = [];
    for (let e = 0; e < total; e++) {
      const u = e % L / RES;
      const x = e < L ? u : e < 2 * L ? N : e < 3 * L ? N - u : 0;
      const z = e < L ? 0 : e < 2 * L ? u : e < 3 * L ? N : N - u;
      const y = rim[e];
      const rock = 0.9 + 0.45 * Math.sin(x * 0.83 + z) + 0.19 * Math.cos(x * 2.4 - z * 2);
      const spread = rock * THREE.MathUtils.smoothstep(y - WATER_Y, 0, 2);
      const dx = spread * (x / N * 2 - 1), dz = spread * (z / N * 2 - 1);
      pos.push(x, y, z, x + dx * 0.44, y - (y - SKIRT_BOTTOM) * 0.26, z + dz * 0.44,
        x + dx * 1.7, SKIRT_BOTTOM, z + dz * 1.7);
      for (let k = 0; k < 2; k++) {
        const a = e * 3 + k, b = ((e + 1) % total) * 3 + k;
        idx.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.skirt.geometry.dispose();
    this.skirt.geometry = g;
  }

  /** Ray vs heightfield: march then bisect. Returns the hit point or null. */
  raycast(ray: THREE.Ray, maxDist = 400): THREE.Vector3 | null {
    const p = new THREE.Vector3();
    let prev = 0, t = 0;
    const dt = 0.2;
    // start where the ray enters the column above the cove
    for (; t < maxDist; t += dt) {
      ray.at(t, p);
      if (p.x < -2 || p.z < -2 || p.x > N + 2 || p.z > N + 2) { if (t > 0 && p.y < -3) break; prev = t; continue; }
      const h = this.shown(Math.min(N, Math.max(0, p.x)), Math.min(N, Math.max(0, p.z)));
      if (p.y <= h) {
        let lo = prev, hi = t;
        for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; ray.at(m, p); const hm = this.shown(Math.min(N, Math.max(0, p.x)), Math.min(N, Math.max(0, p.z))); if (p.y <= hm) hi = m; else lo = m; }
        ray.at(hi, p);
        if (p.x < 0 || p.z < 0 || p.x > N || p.z > N) return null;
        return p;
      }
      prev = t;
    }
    return null;
  }
}
