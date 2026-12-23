import { ridgeRise, roofProfile, vkind } from "../model/house-model.ts";
import type { House, Volume } from "../model/world.ts";

/**
 * Procedural roof-join planning for multi-volume houses.
 *
 * Rather than letting adjoining gable/shed roofs intersect blindly with protruding overhangs,
 * bargeboards, and buried gable triangles, each pitched volume inspects its neighbours in the
 * same house and produces exact per-slope end functions `aLo(t)` / `aHi(t)` (linear in slope
 * parameter t ∈ [0, 1] from eave to ridge), plus V-notches on receiving side slopes for
 * T-junctions and hip cap beams for mitered L-corners.
 */

export const ROOF_ROWS = 7;

export interface RoofSeat {
  alongX: boolean;
  shed: boolean;
  drop: number;
  rise: number;
  clearance: (out: number) => number;
}

/** Sample the same straight strips as the tiles, at the outer face of the trim.
 * Keep the ridge fixed and limit eave drop only if the wall itself would emerge. */
export function roofSeat(v: Volume): RoofSeat {
  const w = v.x1 - v.x0, d = v.z1 - v.z0, alongX = v.ridgeX ?? w >= d;
  const shed = vkind(v) !== "tower" && v.roof === "shed";
  const run = (alongX ? d : w) / (shed ? 1 : 2);
  const rise = ridgeRise(v), ov = v.overhang;
  const sample = (out: number) => {
    const row = Math.max(0, ov - out) / (run + ov + (shed ? 0.05 : 0)) * ROOF_ROWS;
    const i = Math.floor(row), f = row - i;
    return roofProfile(i / ROOF_ROWS, v.curve) * (1 - f) + roofProfile((i + 1) / ROOF_ROWS, v.curve) * f;
  };
  const wall = sample(0);
  const drop = Math.min(0.2, ov * rise / run, (0.045 + rise * wall) / (1 - wall));
  const clearance = (out: number) => 0.06 - drop + (rise + drop) * sample(out) - 0.015;
  return { alongX, shed, drop, rise, clearance };
}

/** Linear end bound along a roof's ridge axis from t=0 (eave) to t=1 (ridge). */
export interface SlopeBound {
  eave: number;
  ridge: number;
}

/** A V-shaped cutout in a receiving side slope where a perpendicular gable wing joins it. */
export interface SlopeNotch {
  center: number;
  halfWidth: number;
  tMeet: number;
}

/** Extra angled hip ridge cap emitted once for a mitered L-corner (ridge a0,c0 to outer eave a1,c1). */
export interface HipCap {
  a0: number; c0: number;
  a1: number; c1: number;
}

export interface RoofJoinPlan {
  /** Per-slope (keyed by cross-axis sign: -1 or +1) bounds along the ridge axis. */
  slopeLo: Record<-1 | 1, SlopeBound>;
  slopeHi: Record<-1 | 1, SlopeBound>;
  /** Whether each gable/shed verge end is exposed (draws bargeboard & gable-end wall). */
  vergeLo: boolean;
  vergeHi: boolean;
  /** Ridge beam span along the ridge axis. */
  ridgeLo: number;
  ridgeHi: number;
  /** V-notches on each receiving side slope (-1 or +1), sorted by center. */
  notches: Record<-1 | 1, SlopeNotch[]>;
  /** Outer hip cap beams for mitered L-corners (emitted by the end-butting volume). */
  hipCaps: HipCap[];
}

export interface VolumeRoofInfo {
  yb: number;
  yE: number;
  ridgeY: number;
  rise: number;
  alongX: boolean;
  roofType: "flat" | "gable" | "shed" | "hip" | "lookout";
}

/** Compute shared roof vertical parameters for every volume of a house. */
export function houseRoofInfo(h: House, ybs: number[], clearances: number[]): VolumeRoofInfo[] {
  return h.volumes.map((v, i) => {
    const kind = vkind(v);
    const yb = ybs[i];
    const w = v.x1 - v.x0, d = v.z1 - v.z0, alongX = v.ridgeX ?? w >= d;
    if (kind === "lookout") return { yb, yE: yb, ridgeY: yb, rise: 0, alongX, roofType: "lookout" };
    const roofType = kind === "tower" ? "hip" : v.roof;
    if (roofType === "flat") return { yb, yE: yb, ridgeY: yb, rise: 0, alongX, roofType: "flat" };
    const { rise, drop: normalDrop } = roofSeat(v);
    const drop = Math.min(normalDrop, yb - clearances[i] - 0.085);
    const yE = yb + 0.06 - drop;
    const ridgeY = yE + (rise + drop) * roofProfile(1, v.curve);
    return { yb, yE, ridgeY, rise: ridgeY - yE, alongX, roofType };
  });
}

const EPS = 0.06;

/** Plan clean procedural joins for a gable or shed volume against its house neighbours. */
export function planRoofJoins(h: House, vi: number, infos: VolumeRoofInfo[]): RoofJoinPlan {
  const v = h.volumes[vi], info = infos[vi];
  const alongX = info.alongX;
  const w = v.x1 - v.x0, d = v.z1 - v.z0;
  const lenA = alongX ? w : d, span = alongX ? d : w, half = span / 2;
  const cx = (v.x0 + v.x1) / 2, cz = (v.z0 + v.z1) / 2;
  const vA0 = alongX ? v.x0 : v.z0, vA1 = alongX ? v.x1 : v.z1;
  const vC0 = alongX ? v.z0 : v.x0, vC1 = alongX ? v.z1 : v.x1;
  const ov = v.overhang, endOv = ov * 0.7;

  const defLo: SlopeBound = { eave: -lenA / 2 - endOv, ridge: -lenA / 2 - endOv };
  const defHi: SlopeBound = { eave: lenA / 2 + endOv, ridge: lenA / 2 + endOv };
  const plan: RoofJoinPlan = {
    slopeLo: { [-1]: { ...defLo }, [1]: { ...defLo } },
    slopeHi: { [-1]: { ...defHi }, [1]: { ...defHi } },
    vergeLo: true,
    vergeHi: true,
    ridgeLo: -lenA / 2 - endOv - 0.02,
    ridgeHi: lenA / 2 + endOv + 0.02,
    notches: { [-1]: [], [1]: [] },
    hipCaps: [],
  };

  if (h.volumes.length < 2 || (info.roofType !== "gable" && info.roofType !== "shed")) return plan;

  const setEnd = (dir: -1 | 1, neg: SlopeBound, pos: SlopeBound, ridge: number) => {
    if (dir < 0) {
      plan.slopeLo[-1] = neg;
      plan.slopeLo[1] = pos;
      plan.vergeLo = false;
      plan.ridgeLo = ridge;
    } else {
      plan.slopeHi[-1] = neg;
      plan.slopeHi[1] = pos;
      plan.vergeHi = false;
      plan.ridgeHi = ridge;
    }
  };

  const toA = (coord: number) => coord - (alongX ? cx : cz);
  const hasEndNeighbour = (oi: number, endAlongX: boolean, face: number, span0: number, span1: number) =>
    h.volumes.some((u, ui) => {
      if (ui === oi || ui === vi) return false;
      const uNear = endAlongX ? (Math.abs(u.x0 - face) <= EPS || Math.abs(u.x1 - face) <= EPS) : (Math.abs(u.z0 - face) <= EPS || Math.abs(u.z1 - face) <= EPS);
      if (!uNear) return false;
      const u0 = endAlongX ? u.z0 : u.x0, u1 = endAlongX ? u.z1 : u.x1;
      return Math.min(u1, span1) - Math.max(u0, span0) >= 0.25;
    });

  // 1. Check both gable/shed ends (-1 and +1) against touching volumes.
  for (const dir of [-1, 1] as const) {
    const faceA = dir < 0 ? vA0 : vA1;
    let bestWall = false;
    let handled = false;

    for (let oi = 0; oi < h.volumes.length; oi++) {
      if (oi === vi) continue;
      const o = h.volumes[oi], oiInfo = infos[oi];
      const oA0 = alongX ? o.x0 : o.z0, oA1 = alongX ? o.x1 : o.z1;
      const oC0 = alongX ? o.z0 : o.x0, oC1 = alongX ? o.z1 : o.x1;

      // Does `o` touch this end face of `v` with meaningful overlap across `v`'s span?
      const oNear = dir < 0 ? oA1 : oA0;
      const oFar = dir < 0 ? oA0 : oA1;
      if (Math.abs(oNear - faceA) > EPS) continue;
      const cOverlap = Math.min(vC1, oC1) - Math.max(vC0, oC0);
      if (cOverlap < 0.25) continue;

      // 1a. Taller wall butt (e.g. wing meeting a 2-storey or passage-lifted wall): flush seam, no overhang/bargeboard.
      if (oiInfo.yb > info.yb + 0.03) {
        bestWall = true;
        continue;
      }

      // 1b. Collinear same-axis matching gable/shed: seamless inline continuation.
      if (oiInfo.alongX === alongX && oiInfo.roofType === info.roofType &&
          Math.abs(oiInfo.yb - info.yb) <= 0.03 && Math.abs(oiInfo.ridgeY - info.ridgeY) <= 0.15 &&
          Math.abs(oC0 - vC0) <= EPS && Math.abs(oC1 - vC1) <= EPS) {
        const b: SlopeBound = { eave: dir * (lenA / 2), ridge: dir * (lenA / 2) };
        setEnd(dir, b, b, dir * (lenA / 2));
        handled = true;
        break;
      }

      // 1c. Perpendicular gable/hip join (L-corner miter or T-junction valley).
      if (info.roofType === "gable" && oiInfo.alongX !== alongX &&
          (oiInfo.roofType === "gable" || oiInfo.roofType === "hip") &&
          Math.abs(oiInfo.yb - info.yb) <= 0.03 && Math.abs(oiInfo.yE - info.yE) <= 0.03) {
        const oHalf = Math.abs(oFar - oNear) / 2;
        const oRidgeA = toA((oNear + oFar) / 2);
        const oNearA = toA(oNear);
        const oFarA = toA(oFar);
        const oOv = o.overhang;

        // Check for a true L-corner: equal-ish ridge height, gable neighbour extending past `v`, exactly one flush outer side.
        const flushNeg = Math.abs(vC0 - oC0) <= EPS;
        const flushPos = Math.abs(vC1 - oC1) <= EPS;
        const withinO = vC0 >= oC0 - EPS && vC1 <= oC1 + EPS;
        const oExtendsPastV = (oC1 - oC0) > (vC1 - vC0) + 0.25;
        const flushFace = flushNeg ? oC0 : oC1;
        if (oiInfo.roofType === "gable" && withinO && oExtendsPastV && flushNeg !== flushPos &&
            Math.abs(oiInfo.ridgeY - info.ridgeY) <= 0.15 &&
            !hasEndNeighbour(oi, oiInfo.alongX, flushFace, oA0, oA1)) {
          const sOuter: -1 | 1 = flushNeg ? -1 : 1;
          const outer: SlopeBound = { eave: oFarA + dir * oOv, ridge: oRidgeA };
          const inner: SlopeBound = { eave: oNearA - dir * oOv, ridge: oRidgeA };
          setEnd(dir, sOuter < 0 ? outer : inner, sOuter > 0 ? outer : inner, oRidgeA);
          plan.hipCaps.push({
            a0: oRidgeA, c0: 0,
            a1: oFarA + dir * oOv, c1: sOuter * (half + ov),
          });
          handled = true;
          break;
        }

        // T-junction: `v`'s gable butts into `o`'s side slope.
        if (withinO && oiInfo.ridgeY >= info.ridgeY - 0.08) {
          const tMeet = Math.min(1, info.rise / Math.max(0.01, oiInfo.rise));
          const aMeet = (oNearA - dir * oOv) + dir * (oHalf + oOv) * tMeet;
          const valley: SlopeBound = { eave: oNearA - dir * oOv, ridge: aMeet };
          setEnd(dir, valley, valley, aMeet);
          handled = true;
          break;
        }
      }

      // Any other same-height roof contact (e.g. shed into perpendicular roof): trim flush.
      if (oiInfo.roofType !== "flat" && oiInfo.yb >= info.yb - 0.03) {
        bestWall = true;
      }
    }

    if (!handled && bestWall) {
      const b: SlopeBound = { eave: dir * (lenA / 2 + 0.02), ridge: dir * (lenA / 2 + 0.02) };
      setEnd(dir, b, b, dir * (lenA / 2 + 0.02));
    }
  }

  // 2. Check both side slopes (-1 and +1) for perpendicular gable wings joining `v` (L-corner owner or T-junction host).
  if (info.roofType !== "gable") return plan;

  for (let oi = 0; oi < h.volumes.length; oi++) {
    if (oi === vi) continue;
    const o = h.volumes[oi], oiInfo = infos[oi];
    if (oiInfo.roofType !== "gable" || oiInfo.alongX === alongX) continue;
    if (Math.abs(oiInfo.yb - info.yb) > 0.03 || Math.abs(oiInfo.yE - info.yE) > 0.03) continue;

    // `o` runs along `v`'s C axis; check if `o`'s end touches `v`'s -C or +C side wall.
    const oC0 = alongX ? o.z0 : o.x0, oC1 = alongX ? o.z1 : o.x1;
    const oA0 = alongX ? o.x0 : o.z0, oA1 = alongX ? o.x1 : o.z1;
    let cSide: -1 | 1 | 0 = 0;
    if (Math.abs(oC1 - vC0) <= EPS) cSide = -1;
    else if (Math.abs(oC0 - vC1) <= EPS) cSide = 1;
    if (!cSide) continue;
    if (oA0 < vA0 - EPS || oA1 > vA1 + EPS) continue;

    const oOv = o.overhang;
    const oHalf = (oA1 - oA0) / 2;
    const oCenterA = toA((oA0 + oA1) / 2);

    // 2a. Symmetric L-corner owner: `v` extends past `o`, `o` is flush with one exposed gable end, equal-ish ridge height.
    const flushLo = Math.abs(oA0 - vA0) <= EPS;
    const flushHi = Math.abs(oA1 - vA1) <= EPS;
    if ((vA1 - vA0) > (oA1 - oA0) + 0.25 && flushLo !== flushHi &&
        Math.abs(oiInfo.ridgeY - info.ridgeY) <= 0.15 &&
        (flushLo ? plan.vergeLo : plan.vergeHi)) {
      const dir: -1 | 1 = flushLo ? -1 : 1;
      const outerA = toA(dir < 0 ? oA0 : oA1);
      const innerA = toA(dir < 0 ? oA1 : oA0);
      const sOuter: -1 | 1 = -cSide as -1 | 1;
      const outer: SlopeBound = { eave: outerA + dir * oOv, ridge: oCenterA };
      const inner: SlopeBound = { eave: innerA - dir * oOv, ridge: oCenterA };
      setEnd(dir, sOuter < 0 ? outer : inner, sOuter > 0 ? outer : inner, oCenterA);
      continue;
    }

    // 2b. T-junction host: cut a V-notch only when `o` sits strictly inside `v`'s ridge span so ends never collapse.
    const halfWidth = oHalf + oOv;
    if (info.ridgeY >= oiInfo.ridgeY - 0.08 &&
        oA0 > vA0 + 0.15 && oA1 < vA1 - 0.15 &&
        oCenterA - halfWidth > plan.slopeLo[cSide].eave + 0.05 &&
        oCenterA + halfWidth < plan.slopeHi[cSide].eave - 0.05) {
      const tMeet = Math.min(1, oiInfo.rise / Math.max(0.01, info.rise));
      plan.notches[cSide].push({
        center: oCenterA,
        halfWidth,
        tMeet,
      });
    }
  }

  // Invariant: never emit a degenerate or inverted slope regardless of multi-way join geometry.
  for (const s of [-1, 1] as const) {
    if (plan.slopeLo[s].eave >= plan.slopeHi[s].eave - 0.05 || plan.slopeLo[s].ridge >= plan.slopeHi[s].ridge - 0.05) {
      plan.slopeLo[s] = { eave: -lenA / 2, ridge: -lenA / 2 };
      plan.slopeHi[s] = { eave: lenA / 2, ridge: lenA / 2 };
      plan.notches[s] = [];
      plan.hipCaps = [];
    }
  }

  plan.notches[-1].sort((a, b) => a.center - b.center);
  plan.notches[1].sort((a, b) => a.center - b.center);
  return plan;
}

/** Subtract sorted intervals `cuts` from `[a0, a1]`, returning remaining visible segments `[s0, s1]`. */
export function subtractSpans(a0: number, a1: number, cuts: [number, number][]): [number, number][] {
  let spans: [number, number][] = [[a0, a1]];
  for (const [c0, c1] of cuts) {
    if (c1 - c0 <= 1e-4) continue;
    const next: [number, number][] = [];
    for (const [s0, s1] of spans) {
      if (c1 <= s0 + 1e-4 || c0 >= s1 - 1e-4) { next.push([s0, s1]); continue; }
      if (c0 > s0 + 1e-4) next.push([s0, c0]);
      if (c1 < s1 - 1e-4) next.push([c1, s1]);
    }
    spans = next;
  }
  return spans;
}
