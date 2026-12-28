// Free first-person strolling along the walkway graph: pure TS rules shared by StreetView and model tests.

import { edgeBetween, walkingHeight, type Paths } from "./villagers.ts";
import type { WalkEdge, WalkNode } from "./world.ts";

export interface StrollState {
  a: string;
  b: string | null;
  t: number;
  /** Horizontal heading in radians (0 = +Z, dx = sin(yaw), dz = cos(yaw)). */
  yaw: number;
  x: number;
  y: number;
  z: number;
}

const SPEED = 2.4;

function incident(paths: Paths, id: string): { edge: WalkEdge; other: WalkNode }[] {
  const out: { edge: WalkEdge; other: WalkNode }[] = [];
  const edges = paths.edgesOf ? paths.edgesOf(id) : paths.edges.values();
  for (const e of edges) {
    if (e.a !== id && e.b !== id) continue;
    const other = paths.nodes.get(e.a === id ? e.b : e.a);
    if (other) out.push({ edge: e, other });
  }
  return out;
}

function sample(paths: Paths, a: WalkNode, b: WalkNode | null, edge: WalkEdge | undefined, t: number, yaw: number): StrollState {
  if (!b || !edge) return { a: a.id, b: null, t: 0, yaw, x: a.x, y: a.y, z: a.z };
  const clamped = Math.max(0, Math.min(1, t));
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
  const x = a.x + dx * clamped, z = a.z + dz * clamped;
  const y = walkingHeight(paths, edge, a, b, clamped * len, x, z);
  return { a: a.id, b: b.id, t: clamped, yaw, x, y, z };
}

/** Enter free street view on a walkway node or midpoint of an edge. */
export function startStroll(paths: Paths, target: { kind: "node" | "edge"; id: string }, yaw?: number): StrollState | null {
  if (target.kind === "edge") {
    const e = paths.edges.get(target.id);
    const a = e && paths.nodes.get(e.a), b = e && paths.nodes.get(e.b);
    if (!e || !a || !b) return null;
    return sample(paths, a, b, e, 0.5, yaw ?? Math.atan2(b.x - a.x, b.z - a.z));
  }
  const a = paths.nodes.get(target.id);
  if (!a) return null;
  const links = incident(paths, a.id);
  if (!links.length) return sample(paths, a, null, undefined, 0, yaw ?? 0);
  let pick = links[0];
  if (yaw !== undefined) {
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let best = -Infinity;
    for (const l of links) {
      const len = Math.hypot(l.other.x - a.x, l.other.z - a.z) || 1;
      const dot = ((l.other.x - a.x) * fx + (l.other.z - a.z) * fz) / len;
      if (dot > best) { best = dot; pick = l; }
    }
  }
  const heading = yaw ?? Math.atan2(pick.other.x - a.x, pick.other.z - a.z);
  return sample(paths, a, pick.other, pick.edge, 0, heading);
}

/** Choose the incident branch at `node` best aligned with desired world direction `(dx, dz)`. */
function chooseBranch(paths: Paths, node: WalkNode, dx: number, dz: number, skip?: string) {
  let best: { edge: WalkEdge; other: WalkNode; dot: number } | null = null;
  for (const link of incident(paths, node.id)) {
    if (link.other.id === skip) continue;
    const len = Math.hypot(link.other.x - node.x, link.other.z - node.z);
    if (len < 1e-4) continue;
    const dot = ((link.other.x - node.x) * dx + (link.other.z - node.z) * dz) / len;
    if (dot > 0.25 && (!best || dot > best.dot)) best = { ...link, dot };
  }
  return best;
}

/** Advance a free stroll along the walk graph, choosing branches by look/input direction.
 * Returns null if the current walkway was deleted or undone. */
export function stepStroll(paths: Paths, state: StrollState, forward: number, strafe: number, dt: number, speed = SPEED): StrollState | null {
  let a = paths.nodes.get(state.a);
  if (!a) return null;
  let b = state.b ? paths.nodes.get(state.b) ?? null : null;
  let edge = b ? edgeBetween(paths, a.id, b.id) : undefined;
  if (state.b && (!b || !edge)) return null;

  // Forward along +yaw = (sin(yaw), cos(yaw)); right = (-cos(yaw), sin(yaw)).
  const fx = Math.sin(state.yaw), fz = Math.cos(state.yaw);
  const rx = -fz, rz = fx;
  let vx = fx * forward + rx * strafe, vz = fz * forward + rz * strafe;
  const mag = Math.hypot(vx, vz);
  if (mag < 1e-4 || dt <= 0) return sample(paths, a, b, edge, state.t, state.yaw);
  vx /= mag; vz /= mag;

  let t = state.t;
  let remain = Math.min(1, mag) * speed * Math.min(dt, 0.25);

  for (let hops = 0; hops < 6 && remain > 1e-5; hops++) {
    if (!b || !edge) {
      const next = chooseBranch(paths, a, vx, vz);
      if (!next) break;
      b = next.other; edge = next.edge; t = 0;
    }
    const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz);
    if (len < 1e-4) break;
    const ux = dx / len, uz = dz / len;
    const align = vx * ux + vz * uz;

    // Near either endpoint, allow turning onto a side branch when looking away from the current span.
    if (t * len < 0.35 && Math.abs(align) < 0.65) {
      const turn = chooseBranch(paths, a, vx, vz, b.id);
      if (turn && turn.dot > Math.max(0.25, Math.abs(align) + 0.05)) {
        remain = Math.max(0, remain - t * len);
        b = turn.other; edge = turn.edge; t = 0;
        continue;
      }
    }
    if ((1 - t) * len < 0.35 && Math.abs(align) < 0.65) {
      const turn = chooseBranch(paths, b, vx, vz, a.id);
      if (turn && turn.dot > Math.max(0.25, Math.abs(align) + 0.05)) {
        remain = Math.max(0, remain - (1 - t) * len);
        a = b; b = turn.other; edge = turn.edge; t = 0;
        continue;
      }
    }

    if (Math.abs(align) < 0.12) break;
    const step = remain * align;
    const nextDist = t * len + step;
    if (nextDist > len) {
      remain -= (len - t * len) / Math.abs(align);
      const next = chooseBranch(paths, b, vx, vz, a.id);
      if (next) { a = b; b = next.other; edge = next.edge; t = 0; }
      else { t = 1; break; }
    } else if (nextDist < 0) {
      remain -= (t * len) / Math.abs(align);
      const next = chooseBranch(paths, a, vx, vz, b.id);
      if (next) { b = next.other; edge = next.edge; t = 0; }
      else { t = 0; break; }
    } else {
      t = nextDist / len;
      remain = 0;
    }
  }
  return sample(paths, a, b, edge, t, state.yaw);
}
