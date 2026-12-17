import { MAX_FLOORS, MAX_LEVEL, N, WATER_Y, validFrame, type Framed, type House, type Prop, type WalkEdge, type WalkNode } from "./schema.ts";
import { SHOP_DIMS } from "./shop-rules.ts";
import type { World } from "./world.ts";

function b64(a: Uint8Array) { let s = ""; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); }
function unb64(s: string) { const b = atob(s); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }

type RecordData = Record<string, unknown>;
function requireSave(ok: unknown): asserts ok { if (!ok) throw new Error("Invalid Grotto save"); }
function record(v: unknown): RecordData { requireSave(v && typeof v === "object" && !Array.isArray(v)); return v as RecordData; }
function num(v: unknown, min = -10000, max = 10000): asserts v is number { requireSave(typeof v === "number" && Number.isFinite(v) && v >= min && v <= max); }
function integer(v: unknown, min: number, max: number) { num(v, min, max); requireSave(Number.isInteger(v)); }
function choice(v: unknown, choices: readonly unknown[]) { requireSave(choices.includes(v)); }
function bool(v: unknown) { requireSave(typeof v === "boolean"); }
function text(v: unknown): asserts v is string { requireSave(typeof v === "string" && v.length > 0 && v.length <= 256); }
function entries<T extends { id: string }>(v: unknown, validate: (r: RecordData) => void): Map<string, T> {
  requireSave(Array.isArray(v) && v.length <= 10000);
  const out = new Map<string, T>();
  for (const item of v) { const r = record(item); text(r.id); requireSave(!out.has(r.id)); validate(r); out.set(r.id, structuredClone(r) as unknown as T); }
  return out;
}

export function encodeWorld(world: Pick<World, "heights" | "paint" | "houses" | "nodes" | "edges" | "props">) {
  return {
    v: 2, n: N,
    heights: b64(world.heights), paint: b64(world.paint),
    houses: structuredClone([...world.houses.values()]), nodes: structuredClone([...world.nodes.values()]),
    edges: structuredClone([...world.edges.values()]), props: structuredClone([...world.props.values()].map(({ carved, ...p }) => p)),
  };
}

/** Validate the entire payload before touching the live world. */
export function decodeWorld(input: unknown) {
  const s = record(input);
  requireSave((s.v === 1 || s.v === 2) && s.n === N);
  return decodeWorldData(s);
}

function validateRect(v: RecordData) {
  for (const k of ["x0", "z0", "x1", "z1"]) num(v[k], 0, N);
  requireSave((v.x1 as number) > (v.x0 as number) && (v.z1 as number) > (v.z0 as number));
}

function decodeWorldData(s: RecordData) {
  requireSave(typeof s.heights === "string" && typeof s.paint === "string");
  requireSave(s.heights.length === Math.ceil(N * N / 3) * 4 && s.paint.length === Math.ceil(N * N * 4 / 3) * 4);
  const heights = unb64(s.heights), paint = unb64(s.paint);
  requireSave(heights.length === N * N && paint.length === N * N * 4 && heights.every(l => l <= MAX_LEVEL));
  const houses = entries<House>(s.houses, h => {
    requireSave(validFrame(h as Framed));
    num(h.seed); integer(h.palette, 0, 7); choice(h.style, ["plaster", "plank", "stone"]); choice(h.foundation, ["auto", "stilts", "keyed", "rock"]);
    if (h.benchY !== undefined) num(h.benchY, WATER_Y + 0.05, 12);
    if (h.extension !== undefined) {
      const { y, site } = record(h.extension);
      num(y, WATER_Y, 12);
      requireSave(h.benchY === undefined && Array.isArray(site) && site.length > 0 && site.length <= 128);
      for (const item of site) validateRect(record(item));
    }
    bool(h.shutters); bool(h.boxes); bool(h.awning);
    requireSave(Array.isArray(h.volumes) && h.volumes.length > 0 && h.volumes.length <= 128);
    for (const item of h.volumes) {
      const v = record(item);
      validateRect(v);
      integer(v.floors, 1, MAX_FLOORS); choice(v.roof, ["gable", "hip", "flat", "shed"]); choice(v.ridgeX, [null, true, false]);
      num(v.pitch, 0.5, 1.6); num(v.curve, -1, 1); num(v.overhang, 0.05, 0.45);
      if (v.wing !== undefined) bool(v.wing);
      if (v.kind !== undefined) choice(v.kind, ["room", "tower", "lookout"]);
      if (v.openings !== undefined) for (const [k, value] of Object.entries(record(v.openings))) { requireSave(/^\d+:\d+:\d+$/.test(k)); choice(value, ["window", "wall", "door"]); }
    }
  });
  // Wall docks can sit just beyond the grid when attached to an outermost house.
  const nodes = entries<WalkNode>(s.nodes, n => { num(n.x, -1, N + 1); num(n.z, -1, N + 1); num(n.y, -3, 20); num(n.pad, 0, 5); });
  const edges = entries<WalkEdge>(s.edges, e => {
    text(e.a); text(e.b); requireSave(e.a !== e.b && nodes.has(e.a) && nodes.has(e.b));
    num(e.width, 0.1, 5); choice(e.style, ["deck", "rope", "path"]); bool(e.rail);
  });
  const props = entries<Prop>(s.props, p => {
    choice(p.type, ["palm", "bougainvillea", "scrub", "rock", "barrels", "crates", "lantern", "nets", "laundry", "rowboat", "sloop", "hull", "grotto", "lighthouse", "crane", ...Object.keys(SHOP_DIMS), "fruitGarland", "pennant"]);
    num(p.x, 0, N); num(p.z, 0, N); num(p.rot); num(p.seed);
    if (p.scale !== undefined) num(p.scale, 0.1, 5);
    if (p.opts !== undefined) for (const [k, v] of Object.entries(record(p.opts))) { text(k); if (typeof v === "number") num(v); else text(v); }
    if (p.carved !== undefined) {
      requireSave(p.type === "grotto" && Array.isArray(p.carved) && p.carved.length <= N * N);
      const seen = new Set<number>();
      for (const cell of p.carved) { requireSave(Array.isArray(cell) && cell.length === 3); integer(cell[0], 0, N - 1); integer(cell[1], 0, N - 1); integer(cell[2], 0, MAX_LEVEL); const k = cell[1] * N + cell[0]; requireSave(!seen.has(k)); seen.add(k); }
    }
  });
  for (const edge of edges.values()) if (edge.tavern !== undefined) {
    text(edge.tavern); requireSave(props.get(edge.tavern)?.type === "hull");
  }
  // v1 stored already-carved heights; recover the saved base before applying derived caps.
  if (s.v === 1) for (const p of props.values()) for (const [i, j, l] of p.carved ?? []) heights[j * N + i] = Math.max(heights[j * N + i], l);
  for (const p of props.values()) delete p.carved;
  return { heights, paint, houses, nodes, edges, props };
}
