import * as THREE from "three/webgpu";
import {
  Fn, float, vec2, vec3, color, uniform, attribute, positionWorld, positionLocal, normalWorld, time, mix, smoothstep, sin, cos,
  fract, floor, dot, texture, clamp, max, min, abs, pow, step, length, cameraPosition, normalize, positionWorldDirection,
  mx_noise_float, mx_worley_noise_float, transformNormalToView, hash, normalView, positionView,
} from "three/tsl";
import { N, WATER_Y } from "../model/world.ts";

/** Shared uniforms driven by the day/night cycle and the tools. */
export const U = {
  night: uniform(0),
  sunDir: uniform(new THREE.Vector3(0.4, 0.8, 0.3)),
  sunColor: uniform(new THREE.Color(1, 0.9, 0.75)),
  skyTop: uniform(new THREE.Color("#5aa6d6")),
  skyHorizon: uniform(new THREE.Color("#f3d9b0")),
  brush: uniform(new THREE.Vector4(0, 0, 2, 0)), // x, z, radius, on
  brushColor: uniform(new THREE.Color("#fff1c9")),
  highlight: uniform(new THREE.Vector4(-100, -100, -100, -100)), // x0,z0,x1,z1 of a selection glow
  badHatch: uniform(1), // 1 = diagonal hatch on invalid ghosts/footprints (never colour alone)
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

const hex = (h: string) => color(h);
const n3 = (p: Node) => mx_noise_float(p).mul(0.5).add(0.5);

/** Soft cloud shadows drifting across the cove by day. */
const cloudShade = (p: Node): Node => {
  const n = mx_noise_float(vec3(p.x.mul(0.035).add(time.mul(0.018)), p.z.mul(0.035).add(time.mul(0.006)), time.mul(0.01))).mul(0.5).add(0.5);
  return mix(float(1), float(0.8), smoothstep(0.52, 0.72, n).mul(float(1).sub(U.night)));
};

/** Warm glow from lanterns/windows at night: a low-res light map sampled in world XZ. */
function lightGlow(lightTex: THREE.Texture, p: Node): Node {
  return texture(lightTex, p.xz.div(N)).r;
}

/**
 * Bump mapping for a procedural height (Mikkelsen's surface gradient): tilts the view-space normal by the height's
 * slope across the screen. `dh` is that slope (per pixel, in x and y) for a height in world units, and `sx`, `sy`
 * are the view position's screen derivatives, so the relief keeps its depth at any zoom.
 */
function relief(dh: Node, sx: Node, sy: Node): Node {
  const n = normalView;
  const r1 = sy.cross(n), r2 = n.cross(sx);
  const det = sx.dot(r1);
  const grad = det.sign().mul(dh.x.mul(r1).add(dh.y.mul(r2)));
  const out = det.abs().mul(n).sub(grad);
  return normalize(out.add(n.mul(step(dot(out, out), float(1e-12)))));
}

export function createMaterials(tex: { paint: THREE.Texture; water: import("./terrain.ts").WaterMap; light: THREE.Texture }) {
  const warmLamp = hex("#ffb35c");

  // ---------------- terrain ----------------
  const terrain = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
  terrain.colorNode = Fn(() => {
    const p = positionWorld;
    const nrm = normalWorld;
    const slope = float(1).sub(nrm.y);
    const h = p.y;
    const puv = p.xz.div(N);
    const paint = texture(tex.paint, puv);
    const n1 = n3(p.mul(0.35)), n2 = n3(p.mul(1.6).add(7)), n4 = n3(p.mul(5.2).add(3));

    // dry cove grass: sage to straw, with darker tufts
    const grass = mix(hex("#879460"), hex("#b3a66f"), n1.mul(1.2).sub(0.1).clamp()).mul(mix(0.82, 1.08, n4)).toVar();
    // sand
    const sand = mix(hex("#e8cf9f"), hex("#dcbb85"), n2).mul(mix(0.94, 1.04, n4));
    const wetSand = hex("#b99a6e");
    // Broad ochre faces interrupt the finer sediment. Pale seams pinch out along a ledge.
    const seam = n3(vec3(p.x.mul(0.16), h.mul(0.47), p.z.mul(0.16)));
    const band = fract(h.mul(0.81).add(n1.mul(1.05)).add(n2.mul(0.18)).add(seam.mul(1.5)));
    const strataA = mix(hex("#e2ab70"), hex("#c98556"), smoothstep(0.28, 0.58, band));
    const chalk = smoothstep(0.77, 0.94, band).mul(smoothstep(0.29, 0.62, seam));
    const strata = mix(mix(strataA, hex("#edd0a0"), chalk), hex("#cc905a"), smoothstep(0.55, 0.79, n1).mul(0.65))
      .mul(mix(0.8, 1.06, n4)).mul(mix(0.7, 1, smoothstep(WATER_Y, WATER_Y + 0.6, h)));
    // seabed
    const seabed = mix(hex("#e3cf9e"), hex("#bfae7c"), n2);

    const col = grass.toVar();
    // beach and wet sand near the waterline on flat ground
    const beachT = smoothstep(WATER_Y + 0.75, WATER_Y + 0.45, h);
    col.assign(mix(col, sand, beachT));
    col.assign(mix(col, wetSand, smoothstep(WATER_Y + 0.22, WATER_Y + 0.02, h).mul(0.7)));
    // painted surfaces
    const cob = mx_worley_noise_float(p.xz.mul(3.2));
    const cobble = mix(hex("#8d7f6c"), hex("#cdbb9c"), smoothstep(0.08, 0.3, cob)).mul(mix(0.9, 1.05, n4));
    const path = mix(hex("#c2a276"), hex("#a98a60"), n2);
    const green = mix(hex("#6f8a45"), hex("#8fa352"), n4);
    const bloom = step(0.84, n3(p.mul(7.3))).mul(step(0.45, n2));
    const greenery = mix(green, hex("#c9577a"), bloom.mul(0.85));
    col.assign(mix(col, sand, paint.a.mul(0.9)));
    col.assign(mix(col, path, paint.r));
    col.assign(mix(col, cobble, paint.g));
    col.assign(mix(col, greenery, paint.b));
    // cliffs win on steep ground; a grassy lip on top edges
    col.assign(mix(col, strata, smoothstep(0.15, 0.56, slope.add(n2.sub(0.5).mul(0.28)))));
    // underwater seabed with caustics
    const under = smoothstep(WATER_Y + 0.02, WATER_Y - 0.12, h);
    const depth = clamp(float(WATER_Y).sub(h), 0, 4);
    const ca = mx_worley_noise_float(vec3(p.x.mul(1.3), p.z.mul(1.3), time.mul(0.35)));
    const cb = mx_worley_noise_float(vec3(p.x.mul(1.1).add(4), p.z.mul(1.1), time.mul(0.28).add(2)));
    const caust = pow(float(1).sub(min(ca, cb)).clamp(), 4.5).mul(smoothstep(3.5, 0.2, depth)).mul(float(1).sub(U.night.mul(0.8)));
    const sub = mix(seabed, strata, smoothstep(0.35, 0.6, slope)).add(vec3(caust.mul(0.55), caust.mul(0.6), caust.mul(0.5)));
    col.assign(mix(col, sub, under));
    // brush ring
    const bd = length(p.xz.sub(U.brush.xy));
    const ring = smoothstep(0.09, 0.0, abs(bd.sub(U.brush.z))).add(smoothstep(U.brush.z, 0, bd).mul(0.12));
    col.assign(col.mul(cloudShade(p)));
    col.assign(mix(col, U.brushColor, ring.mul(U.brush.w).clamp()));
    return col;
  })();
  terrain.emissiveNode = Fn(() => {
    const g = lightGlow(tex.light, positionWorld);
    return warmLamp.mul(g.mul(g).mul(U.night).mul(0.4));
  })();

  // ---------------- water ----------------
  const water = new THREE.MeshStandardNodeMaterial({ roughness: 0.12, metalness: 0.0, transparent: true });
  water.depthWrite = false;
  water.fog = false; // sea haze is already mixed into the horizon below
  const wave = (p: Node, t: Node) => sin(p.x.mul(0.9).add(t.mul(1.1))).mul(0.5)
    .add(sin(p.z.mul(1.3).sub(t.mul(0.8)).add(p.x.mul(0.4))).mul(0.35))
    .add(sin(p.x.mul(2.7).add(p.z.mul(2.1)).add(t.mul(2.2))).mul(0.15));
  water.positionNode = Fn(() => {
    const p = positionLocal;
    return vec3(p.x, p.y.add(wave(positionWorld, time).mul(0.025)), p.z);
  })();
  const map = tex.water;
  const wake = uniform(map.wake);
  const viewWater = normalize(cameraPosition.sub(positionWorld));
  const toCam = viewWater.xz.div(max(length(viewWater.xz), 0.001));
  const across = vec2(toCam.y, toCam.x.negate());
  // A single moving field of short brush strokes breaks up reflected colours, glints and lanterns.
  const shimmer = n3(vec3(positionWorld.x.mul(2.4), positionWorld.z.mul(7.5), time.mul(0.86)));
  const ripple = mx_noise_float(vec3(positionWorld.x.mul(1.8), positionWorld.z.mul(1.8), time.mul(0.44)));
  water.normalNode = Fn(() => {
    const p = positionWorld, t = time;
    // Analytic swell slopes instead of evaluating the wave four times per pixel.
    const a = cos(p.x.mul(0.9).add(t.mul(1.1)));
    const b = cos(p.z.mul(1.3).sub(t.mul(0.8)).add(p.x.mul(0.4)));
    const c = cos(p.x.mul(2.7).add(p.z.mul(2.1)).add(t.mul(2.2)));
    const hx = a.mul(0.45).add(b.mul(0.14)).add(c.mul(0.405));
    const hz = b.mul(0.455).add(c.mul(0.315));
    return transformNormalToView(normalize(vec3(hx.mul(-0.12).add(ripple.mul(0.085)), 1, hz.mul(-0.12).add(shimmer.sub(0.5).mul(0.14)))));
  })();
  const waterSample = Fn(() => {
    const p = positionWorld.xz;
    const margin = min(p, vec2(N).sub(p));
    const edge = min(margin.x, margin.y);
    // The bed ends at the map edge. Hide it before it ends, but continue the colour ramp out to sea.
    const s = texture(map, p.mul(1 - 1 / map.image.width).div(N).add(0.5 / map.image.width));
    const depth = s.r.mul(4);
    // A cliff drops steeply into deep water. Don't extend its zero-depth texels out to sea.
    const uneven = sin(p.x.mul(0.75).add(p.y.mul(0.42))).mul(0.65).add(ripple.mul(0.25));
    const offshore = float(1).sub(smoothstep(-2.4, 0, edge.add(uneven.mul(0.35))));
    const shelf = float(1).sub(smoothstep(-5, 3, edge.add(uneven)));
    const sea = mix(offshore, shelf, smoothstep(0.2, 1.7, depth));
    return vec3(mix(depth, 4, sea), s.g.mul(smoothstep(-0.5, 0, edge)), smoothstep(0, 2.5, edge));
  });
  const ws = waterSample();
  const depthN = ws.x, foamPost = ws.y;
  const foam = Fn(() => {
    const p = positionWorld, t = time;
    const n = ripple.mul(0.5).add(0.5);
    const edge = float(0.12).add(sin(t.mul(1.4).add(p.x.mul(0.7)).add(p.z.mul(0.5))).mul(0.05)).add(n.mul(0.08));
    const line = float(1).sub(smoothstep(edge.mul(0.35), edge, depthN)).mul(mix(0.5, 1, n));
    const crest = abs(depthN.sub(edge.mul(2.2)).add(shimmer.sub(0.5).mul(0.08)));
    const band = float(1).sub(smoothstep(0.01, 0.065, crest)).mul(smoothstep(0.32, 0.7, n)).mul(0.62);
    const post = smoothstep(0.25, 0.78, foamPost.mul(n.mul(0.8).add(0.45))).mul(0.85);
    // Diverging bow waves and a shorter, broken ribbon of churn behind the stern.
    const strength = length(wake.zw), heading = wake.zw.div(max(0.001, strength));
    const delta = p.xz.sub(wake.xy);
    const aft = dot(delta, heading).negate();
    const side = abs(dot(delta, vec2(heading.y, heading.x.negate())));
    const bow = abs(side.sub(aft.mul(0.29).add(0.58)).add(ripple.mul(0.18)));
    const arms = float(1).sub(smoothstep(0.02, 0.2, bow)).mul(smoothstep(-1.8, -0.4, aft));
    const churn = float(1).sub(smoothstep(0.12, 0.8, side)).mul(smoothstep(1.4, 2.2, aft));
    const trail = max(arms, churn).mul(strength).mul(float(1).sub(smoothstep(1.5, 7, aft))).mul(smoothstep(0.2, 0.77, shimmer));
    return max(max(line, band), max(post, trail));
  })();
  const farFog = smoothstep(70, 330, length(positionWorld.xz.sub(cameraPosition.xz)));
  const seaColour = (reflections: boolean) => Fn(() => {
    const shallow = hex("#6fdcc9"), mid = hex("#22a8ad"), deep = hex("#0e6378"), ocean = hex("#0b4e68");
    const c = mix(shallow, mid, smoothstep(0.0, 1.3, depthN)).toVar();
    c.assign(mix(c, deep, smoothstep(0.7, 2.85, depthN)));
    c.assign(mix(c, ocean, smoothstep(2.65, 4.0, depthN)));
    if (reflections) {
      const jitter = shimmer.sub(0.5).mul(0.95).add(ripple.mul(0.27));
      const uv = positionWorld.xz.add(across.mul(jitter)).div(N);
      const push = toCam.mul(float(1.35).sub(viewWater.y.mul(0.8)).add(jitter.mul(0.45))).div(N);
      const refl = texture(map.reflections, uv.sub(push)).mul(0.65).add(texture(map.reflections, uv.sub(push.mul(2.4))).mul(0.35));
      const brush = smoothstep(0.3, 0.73, shimmer).mul(0.43).add(0.055).mul(ws.z);
      c.assign(c.mul(float(1).sub(refl.a.mul(brush))).add(refl.rgb.mul(brush)));
    }
    c.assign(mix(c, hex("#f6f1e2"), foam));
    return c.mul(cloudShade(positionWorld)).mul(float(1).sub(farFog));
  })();
  const reflectedSea = seaColour(true), plainSea = seaColour(false);
  water.colorNode = reflectedSea;
  water.opacityNode = Fn(() => {
    const a = mix(float(0.31), float(0.94), smoothstep(0.0, 2.05, depthN)).add(smoothstep(2.1, 3.2, depthN).mul(0.06));
    return max(mix(float(1), a, ws.z), foam.mul(0.95));
  })();
  water.emissiveNode = Fn(() => {
    const fres = pow(float(1).sub(max(viewWater.y, 0)), 4);
    const sky = mix(U.skyHorizon, U.skyTop, 0.35);
    // lantern light smeared across the water toward the viewer
    const p = positionWorld;
    const g = lightGlow(tex.light, p).add(lightGlow(tex.light, p.add(vec3(toCam.x.mul(-0.6), 0, toCam.y.mul(-0.6))))).add(lightGlow(tex.light, p.add(vec3(toCam.x.mul(-1.3), 0, toCam.y.mul(-1.3)))));
    const sunPath = smoothstep(0.45, 0.97, dot(toCam, U.sunDir.xz).negate());
    const glint = smoothstep(0.76, 0.89, shimmer).mul(smoothstep(0.04, 0.42, ripple)).mul(sunPath.add(0.38));
    const near = sky.mul(fres.mul(0.45)).add(warmLamp.mul(g.mul(U.night).mul(shimmer).mul(0.45)).mul(ws.z));
    return mix(near.add(U.sunColor.mul(glint).mul(float(1).sub(U.night))), U.skyHorizon, farFog);
  })();

  // ---------------- buildings / props (one material, vertex colours + a pattern id) ----------------
  // double-sided: thin parametric parts (sails, awnings, hull shells, gable ends) must read from both sides
  const building = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  building.shadowSide = THREE.FrontSide;
  const aCol = attribute("color", "vec3");
  const aMat = attribute("mat", "float");
  const aUv = attribute("uv", "vec2");
  const isM = (id: number) => step(abs(aMat.sub(id)), 0.5);
  // One breeze crosses the merged mesh. Neighbouring cloth vertices move together,
  // while leaves respond more strongly; the picking mesh stays at rest.
  building.positionNode = Fn(() => {
    const p = positionLocal;
    const gust = sin(time.mul(1.35).sub(p.x.mul(0.72)).add(p.z.mul(0.26)));
    const flutter = sin(time.mul(3.7).add(p.y.mul(5)).sub(p.x.mul(1.4)));
    const bend = gust.add(flutter.mul(0.33)).mul(isM(10).mul(0.035).add(isM(8).mul(0.014)));
    return p.add(vec3(bend, bend.mul(0.22), bend.mul(-0.33)));
  })();
  // the patterns that have relief as well as colour: plank gaps, barrel-tile ridges and courses, mortar joints
  const plankRow = aUv.y.div(0.21), tileCourse = fract(aUv.y.div(0.3));
  const plankGap = smoothstep(0.0, 0.07, fract(plankRow)).mul(smoothstep(1.0, 0.93, fract(plankRow)));
  const tileRidge = sin(aUv.x.mul(Math.PI * 2 / 0.24)).mul(0.5).add(0.5);
  const stoneCell = mx_worley_noise_float(vec3(aUv.x.mul(3.4), aUv.y.mul(4.2), 0.5));
  building.colorNode = Fn(() => {
    const p = positionWorld;
    const base = aCol.toVar();
    const uv = aUv;
    const n4 = n3(p.mul(4.5)), n1 = n3(p.mul(0.9).add(11));
    // 1 plaster: mottled, weathered darker toward the ground
    const plaster = mix(base, hex("#fff1cd"), smoothstep(0.47, 0.8, n1).mul(0.09)).mul(mix(0.94, 1.09, n4));
    // 2 planks: board lines along uv.y, each board a slightly different tone
    const bi = floor(plankRow);
    const bt = hash(bi.add(floor(uv.x.div(2.3)).mul(17.0)));
    const gap = mix(plankGap, 0.93, smoothstep(0.14, 0.55, plankRow.fwidth()));
    const grain = n3(vec3(uv.x.mul(0.8), uv.y.mul(14), bi));
    const plank = base.mul(mix(0.86, 1.08, bt)).mul(mix(0.68, 1, gap)).mul(mix(0.92, 1.04, grain));
    // 4 roof tiles: barrel ridges across, courses down the slope
    const ridge = tileRidge, course = tileCourse;
    const tv = hash(floor(uv.x.div(0.24)).add(floor(uv.y.div(0.3)).mul(31.0)));
    const detail = mix(0.72, 1.05, ridge).mul(mix(0.7, 1, smoothstep(0.0, 0.18, course))).mul(mix(0.8, 1.16, tv));
    const tilePixel = max(uv.x.fwidth().div(0.24), uv.y.fwidth().div(0.3));
    const tile = base.mul(mix(detail, 0.85, smoothstep(0.22, 0.65, tilePixel))).mul(mix(0.88, 1.08, n1));
    // 5 stone: cells with mortar
    const cell = stoneCell;
    const stone = mix(base.mul(0.55), base.mul(mix(0.85, 1.1, n4)), smoothstep(0.05, 0.22, cell));
    // 11 sandstone rock
    const band = fract(p.y.mul(0.9).add(n1.mul(1.4)));
    const rock = mix(hex("#e2ab70"), hex("#c98556"), smoothstep(0.35, 0.55, band)).mul(mix(0.78, 1.06, n4));
    // 10 foliage
    const leaf = base.mul(mix(0.75, 1.15, n4));
    const c = base.mul(mix(0.94, 1.03, n4)).toVar();
    c.assign(mix(c, plaster, isM(1)));
    c.assign(mix(c, plank, isM(2)));
    c.assign(mix(c, tile, isM(4)));
    c.assign(mix(c, stone, isM(5)));
    c.assign(mix(c, leaf, isM(10)));
    c.assign(mix(c, rock, isM(11)));
    // glass: deep sea-blue by day
    c.assign(mix(c, mix(hex("#2b4a55"), hex("#3a2a1c"), U.night), isM(6)));
    // 12 glass of a house nobody reaches: the same by day, just dark at night
    c.assign(mix(c, mix(hex("#2b4a55"), hex("#14181b"), U.night), isM(12)));
    // weathering: bottoms of plaster/plank walls are a touch darker and greener near the water
    const damp = smoothstep(WATER_Y + 1.2, WATER_Y, p.y).mul(isM(1).add(isM(2)).clamp());
    c.assign(mix(c, c.mul(vec3(0.7, 0.75, 0.7)), damp.mul(0.6)));
    const submerged = smoothstep(0, 1.55, float(WATER_Y).sub(p.y)).mul(isM(2));
    c.assign(mix(c, hex("#207b7a"), submerged.mul(0.78)));
    return c.mul(cloudShade(p));
  })();
  // relief: the same patterns as a height in world units, so the sun rakes across tiles, boards and stonework.
  // It fades out once a pixel is wider than the detail, where it would only shimmer.
  building.normalNode = Fn(() => {
    const sx = positionView.dFdx(), sy = positionView.dFdy();
    // Each pattern is a smooth wave in step with its painted lines. Its slope is worked out exactly from the wave
    // and how fast the pattern crosses the screen (constant over a flat face); differencing the height between
    // neighbouring pixels instead comes out in 2x2 blocks, which shows as a braided stipple along every board.
    // A wave fades out as its period nears a few pixels (far away, or on the thin edge of a board).
    const slope = (phase: Node, depth: number) => {
      const k = sin(phase.mul(Math.PI * 2)).mul(depth * Math.PI).mul(smoothstep(0.35, 0.1, phase.fwidth()));
      return vec2(phase.dFdx(), phase.dFdy()).mul(k);
    };
    const tile = slope(aUv.x.div(0.24).add(0.25), 0.022).add(slope(aUv.y.div(0.3), 0.014));
    const plank = slope(plankRow, 0.009);
    // stonework has no formula to differentiate, so it keeps the pixel difference and only shows close up
    const stoneH = smoothstep(0.03, 0.3, stoneCell).mul(0.02).mul(smoothstep(0.03, 0.008, max(length(sx), length(sy))));
    const stone = vec2(stoneH.dFdx(), stoneH.dFdy());
    return relief(tile.mul(isM(4)).add(plank.mul(isM(2))).add(stone.mul(isM(5))), sx, sy);
  })();
  building.roughnessNode = Fn(() => mix(float(0.88), float(0.25), isM(6).add(isM(12))).sub(isM(9).mul(0.4)).sub(isM(4).mul(0.22)))();
  building.metalnessNode = Fn(() => isM(9).mul(0.5))();
  building.emissiveNode = Fn(() => {
    const p = positionWorld;
    const flick = sin(time.mul(7).add(hash(floor(p.x.mul(2)).add(floor(p.z.mul(2)).mul(13))).mul(30))).mul(0.06).add(0.94);
    const winVar = hash(floor(p.x.mul(1.3)).add(floor(p.y.mul(1.2)).mul(7.0)).add(floor(p.z.mul(1.3)).mul(19.0)));
    const win = isM(6).mul(smoothstep(winVar.mul(0.25), 0.75, U.night)).mul(mix(0.45, 1.45, winVar)).mul(flick);
    const lamp = isM(7).mul(mix(float(0.25), float(3.2), U.night)).mul(flick);
    const g = lightGlow(tex.light, p).pow(2).mul(U.night).mul(0.24).mul(float(1).sub(isM(6)).sub(isM(12)));
    // stylised rim: a soft sky-coloured edge light on buildings by day
    const view = normalize(cameraPosition.sub(p));
    const rim = pow(float(1).sub(max(dot(normalWorld, view), 0)), 3).mul(0.16).mul(float(1).sub(U.night));
    const hl = step(U.highlight.x, p.x).mul(step(p.x, U.highlight.z)).mul(step(U.highlight.y, p.z)).mul(step(p.z, U.highlight.w));
    const pulse = sin(time.mul(3.5)).mul(0.025).add(0.06);
    const bounce = smoothstep(0, 3.6, p.y).oneMinus().mul(float(1).sub(U.night)).mul(isM(1).add(isM(2)));
    const reflected = vec3(0.006, 0.028, 0.031).mul(bounce);
    return reflected.add(warmLamp.mul(win.add(lamp).add(g))).add(vec3(1.0, 0.9, 0.7).mul(hl.mul(pulse))).add(U.skyHorizon.mul(rim).mul(float(1).sub(isM(6)).sub(isM(12))));
  })();

  // placement ghosts: the item's own colours, softly shaded and tinted (teal = fits, coral + diagonal ink hatch = won't), with a rim;
  // the x-ray copies draw faintly through whatever is in front
  const ghostMat = (tint: string, xray: boolean, hatched = false) => {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: !xray });
    const t = hex(tint);
    m.colorNode = Fn(() => {
      const shade = max(dot(normalWorld, normalize(U.sunDir)), 0).mul(0.45).add(0.6);
      const view = normalize(cameraPosition.sub(positionWorld));
      const rim = pow(float(1).sub(max(dot(normalWorld, view), 0)), 2);
      const base = mix(aCol.mul(shade), t, 0.38).add(t.mul(rim.mul(0.45)));
      if (!hatched || xray) return base;
      // Diagonal architectural hatching gives invalid placement a non-colour signal.
      const stripe = smoothstep(0.42, 0.52, fract(positionWorld.x.add(positionWorld.y).add(positionWorld.z).mul(3.2)));
      return mix(base, base.mul(0.58), stripe.mul(U.badHatch));
    })();
    m.opacityNode = xray ? float(0.11) : Fn(() => {
      const base = sin(time.mul(3.5)).mul(0.035).add(0.52);
      if (!hatched) return base;
      const stripe = smoothstep(0.42, 0.52, fract(positionWorld.x.add(positionWorld.y).add(positionWorld.z).mul(3.2)));
      return mix(base, base.add(0.14), stripe.mul(U.badHatch));
    })();
    return m;
  };
  const ghost = ghostMat("#8ff0dc", false), ghostBad = ghostMat("#ff6f5a", false, true);
  const ghostX = ghostMat("#8ff0dc", true), ghostBadX = ghostMat("#ff6f5a", true, true);
  const footOk = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false });
  footOk.colorNode = hex("#8ff0dc"); footOk.opacityNode = float(0.9);
  const footBad = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false });
  footBad.colorNode = hex("#ff6f5a");
  footBad.opacityNode = Fn(() => {
    const dash = step(0.45, fract(positionWorld.x.add(positionWorld.z).mul(2.4)));
    return mix(float(0.9), mix(float(0.25), float(0.95), dash), U.badHatch);
  })();

  // edit handles hide behind whatever is in front of them; a held or hovered one brightens
  const handle = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  handle.colorNode = attribute("color", "vec3");
  const handleHot = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  // Brighten the painted face without washing out the dark glyph and rim.
  handleHot.colorNode = attribute("color", "vec3").mul(1.25);
  const handleLine = new THREE.LineBasicNodeMaterial({ transparent: true, depthWrite: false });
  handleLine.colorNode = hex("#fff1c9"); handleLine.opacityNode = float(0.85);
  const handleWash = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  handleWash.colorNode = hex("#8ff0dc"); handleWash.opacityNode = float(0.22);

  // ---------------- sky ----------------
  const background = Fn(() => {
    const d = normalize(positionWorldDirection);
    const up = max(d.y, 0);
    const c = mix(U.skyHorizon, U.skyTop, pow(up, 0.55)).toVar();
    const s = max(dot(d, normalize(U.sunDir)), 0);
    c.addAssign(U.sunColor.mul(pow(s, 900).mul(6).add(pow(s, 18).mul(0.25))).mul(float(1).sub(U.night)));
    // Distant headlands only show from low angles. A broken silhouette leaves open sea between them.
    const ridge = sin(d.x.mul(13).add(d.z.mul(7))).mul(0.023).add(sin(d.z.mul(23)).mul(0.013))
      .add(mx_noise_float(vec3(d.x.mul(52), 0, d.z.mul(52))).mul(0.012)).add(0.007);
    const island = smoothstep(-0.002, 0.002, ridge.sub(d.y)).mul(smoothstep(0, 0.006, ridge));
    c.assign(mix(c, vec3(0.52, 0.67, 0.77).mul(U.skyHorizon), island));
    // a few stars at night
    const st = step(0.9975, hash(floor(d.mul(420)).dot(vec3(1, 57, 113)))).mul(U.night).mul(up.mul(3).clamp());
    c.addAssign(vec3(st));
    return c;
  })();

  return { terrain, water, reflectedSea, plainSea, building, ghost, ghostBad, ghostX, ghostBadX, footOk, footBad, handle, handleHot, handleLine, handleWash, background };
}
export type Materials = ReturnType<typeof createMaterials>;
