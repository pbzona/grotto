import * as THREE from "three/webgpu";
import type { App } from "../app.ts";
import type { HandleLayer } from "../handles.ts";
import { FLOOR_H, WATER_Y, houseLocal, housePoint, houseVector, type Volume, type World } from "../../model/world.ts";
import { houseLayout, roofTop, sideLine, walledFloors } from "../../model/house-model.ts";
import { passageLift } from "../../model/passages.ts";
import { landingRadius } from "../../model/walk-profile.ts";
import { PROP_INFO, propRadius } from "../../model/prop-rules.ts";
import { clipStrip, houseBounds, houseOutline, segments, type Reveal, type Selection } from "./types.ts";

/** Reuse the pitched/curved/flat roof the player sees, including its actual lean and ridge direction. */
export function roofFaces(mesh: THREE.Mesh, owner: string, eave: number) {
  const g = mesh.geometry, index = g.index;
  const id = mesh.userData.owners?.indexOf(owner) ?? -1, tri = mesh.userData.triOwner;
  const faces: THREE.Vector3[][] = [];
  if (id < 0 || !tri || !index) return faces;
  const pos = g.getAttribute("position"), nrm = g.getAttribute("normal");
  for (let t = 0; t < tri.length; t++) {
    if (tri[t] !== id) continue;
    const i = index.getX(3 * t);
    if (nrm.getY(i) < 0.1 || pos.getY(i) < eave - 0.22) continue;
    const n = new THREE.Vector3().fromBufferAttribute(nrm, i);
    faces.push([i, index.getX(3 * t + 1), index.getX(3 * t + 2)].map(j => new THREE.Vector3().fromBufferAttribute(pos, j).addScaledVector(n, 0.02)));
  }
  return faces;
}

export function populateHandles(L: HandleLayer, app: App, s: Selection, rv: Reveal, dragging: boolean) {
  const world = app.world;
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const C = { stretch: "#fff1c9", wing: "#6fdcc9", lift: "#f2a65a", move: "#8fd3f0", height: "#e6a676" };
  const cam = app.d.camera.position;
  if (s.kind === "house") {
    const h = world.houses.get(s.id); if (!h) return;
    const v = h.volumes[s.vi] ?? h.volumes[0];
    const lay = houseLayout(world, h);
    const base = lay.base;
    const lift = (part: Volume) => {
      const p = lay.passages.get(h.volumes.indexOf(part));
      return p ? passageLift(p, base) : 0;
    };
    const eave = base + v.floors * FLOOR_H + lift(v);
    const worldPoint = (x: number, y: number, z: number) => {
      const p = housePoint(h, x, z);
      return V(p.x, y, p.z);
    };
    // outline of the selected part
    const corners = houseOutline(h, v, 0.12);
    const ring = (y: number) => corners.flatMap(([x, z], i) => {
      const [nx, nz] = corners[(i + 1) % corners.length];
      return [V(x, y, z), V(nx, y, nz)];
    });
    L.setLines([...ring(base), ...ring(eave), ...corners.flatMap(([x, z]) => [V(x, base, z), V(x, eave, z)])]);
    const wall = (part: Volume, side: number, a?: number, b?: number) => {
      const S = sideLine(part, side), alongX = side % 2 === 0;
      const lo = a ?? (alongX ? part.x0 : part.z0), hi = b ?? (alongX ? part.x1 : part.z1);
      // Float above the wall but behind shutters (0.03), frames (0.035) and floor bands (0.05).
      const washDepth = 0.015;
      const point = (u: number, y: number) => worldPoint(
        (alongX ? u : S.a[0]) + S.n[0] * washDepth + (y - base) * lay.lean[0], y,
        (alongX ? S.a[1] : u) + S.n[1] * washDepth + (y - base) * lay.lean[1],
      );
      // Tint the lintel and upper walls, never a solid wall across the walkway.
      const bottom = lay.passages.get(h.volumes.indexOf(part))?.ceiling ?? base;
      const top = base + walledFloors(part) * FLOOR_H + lift(part);
      return [point(lo, bottom), point(hi, bottom), point(hi, top), point(lo, top)];
    };
    const walls = (part: Volume) => [0, 1, 2, 3].map(side => wall(part, side));
    // stretch: one arrow per wall
    const yMid = base + Math.min(v.floors, 2) * FLOOR_H * 0.5;
    for (let side = 0; side < 4; side++) {
      const S = sideLine(v, side);
      // sit on a stretch of wall that another part of the house does not cover
      const at = (f: number, out: number) => [S.a[0] + (S.b[0] - S.a[0]) * f + S.n[0] * out, S.a[1] + (S.b[1] - S.a[1]) * f + S.n[1] * out];
      const covers = (f: number) => h.volumes.filter((o, oi) => { const [x, z] = at(f, 0.1); return oi !== s.vi && x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1; });
      const f = [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92].find(f => !covers(f).length);
      const [cx, cz] = at(f ?? 0.5, 0.55);
      const y = f !== undefined ? yMid : Math.max(...covers(0.5).map(o => base + o.floors * FLOOR_H + lift(o))) + 0.5;
      const normal = houseVector(h, S.n[0], S.n[1]);
      L.add(worldPoint(cx, y, cz), { t: "side", side }, { glyph: "stretch", label: "Stretch wall", wash: () => [wall(v, side)], color: C.stretch, dir: V(normal.x, 0, normal.z) });
    }
    // wing: each stretch of the hovered wall can be pulled out
    if (rv && "side" in rv) {
      const side = rv.side, S = sideLine(v, side), along = side % 2 === 0;
      const lo = along ? v.x0 : v.z0, hi = along ? v.x1 : v.z1, yT = base + 0.28;
      for (const [a, b] of segments(lo, hi)) {
        const c = (a + b) / 2;
        const ox = along ? c : S.a[0] + S.n[0] * 0.1, oz = along ? S.a[1] + S.n[1] * 0.1 : c;
        if (h.volumes.some((o, oi) => oi !== s.vi && ox > o.x0 && ox < o.x1 && oz > o.z0 && oz < o.z1)) continue;
        const px = along ? c : S.a[0] + S.n[0] * 0.32, pz = along ? S.a[1] + S.n[1] * 0.32 : c;
        L.add(worldPoint(px, yT, pz), { t: "seg", side, a, b }, { glyph: "wing", label: "Add wing", wash: () => [wall(v, side, a, b)], color: C.wing, px: 10 });
      }
      L.setRevealedWash([wall(v, side)]);
    }
    // lift: each stretch along the ridge can be raised, from the eave nearest the camera
    if (rv && "roof" in rv && (v.kind ?? "room") === "room") {
      const alongX = v.x1 - v.x0 >= v.z1 - v.z0;
      const lo = alongX ? v.x0 : v.z0, hi = alongX ? v.x1 : v.z1;
      const segs = segments(lo, hi);
      const eye = houseLocal(h, cam.x, cam.z);
      const near = alongX ? (eye.z > (v.z0 + v.z1) / 2 ? v.z1 + 0.3 : v.z0 - 0.3) : (eye.x > (v.x0 + v.x1) / 2 ? v.x1 + 0.3 : v.x0 - 0.3);
      const roof = dragging ? [] : roofFaces(app.structures, `h:${s.id}:${s.vi}`, eave);
      L.setRevealedWash(roof);
      if (segs.length > 1) for (const [a, b] of segs) {
        const c = (a + b) / 2;
        L.add(alongX ? worldPoint(c, eave + 0.25, near) : worldPoint(near, eave + 0.25, c), { t: "lift", alongX, a, b }, { glyph: "lift", label: "Lift roof section", wash: () => roof.map(face => clipStrip(h, face, alongX ? "x" : "z", a, b)), color: C.lift, px: 10 });
      }
    }
    // move and floors sit just over the roof and whatever stands on it
    const top = worldPoint((v.x0 + v.x1) / 2, base + roofTop(h, v) + lift(v) + 0.3, (v.z0 + v.z1) / 2);
    L.add(top, { t: "move" }, { glyph: "move", label: "Move building", wash: () => h.volumes.flatMap(walls), color: C.move });
    L.add(top, { t: "floors" }, { glyph: "floors", label: "Change storeys", wash: () => walls(v), color: C.height, slot: 1 });
  } else if (s.kind === "node") {
    const n = world.nodes.get(s.id); if (!n) return;
    const at = V(n.x, n.y + 0.2, n.z), es = world.edgesOf(n.id);
    const path = es.some(e => e.style === "path");
    L.add(at, { t: "nodeXZ", id: n.id }, { glyph: "move", label: path ? "Move path point" : "Move post", color: C.move });
    L.add(at, { t: "nodeY" }, { glyph: "updown", label: path ? "Change path height" : "Change post height", color: C.height, slot: 1 });
    // a dead end can be pulled onward
    if (es.length === 1) {
      const o = world.nodes.get(es[0].a === n.id ? es[0].b : es[0].a);
      if (o) {
        const dx = n.x - o.x, dz = n.z - o.z, l = Math.hypot(dx, dz) || 1;
        L.add(V(n.x + dx / l * 0.55, n.y + 0.2, n.z + dz / l * 0.55), { t: "extend", id: n.id }, { glyph: "arrow", label: "Extend walkway", color: C.stretch, dir: V(dx, 0, dz) });
      }
    }
  } else if (s.kind === "edge") {
    const e = world.edges.get(s.id); if (!e) return;
    for (const id of [e.a, e.b]) {
      const n = world.nodes.get(id); if (!n) continue;
      L.add(V(n.x, n.y + 0.2, n.z), { t: "nodeXZ", id: n.id }, { glyph: "move", label: e.style === "path" ? "Move path point" : "Move post", color: C.move });
    }
  } else if (s.kind === "prop") {
    const p = world.props.get(s.id); if (!p) return;
    // in front of the prop, toward the camera, so the prop itself never hides it
    const r = propRadius(p) + 0.2, dx = cam.x - p.x, dz = cam.z - p.z, l = Math.hypot(dx, dz) || 1;
    const x = p.x + dx / l * r, z = p.z + dz / l * r;
    L.add(V(x, Math.max(world.visibleHeight(x, z), WATER_Y) + 0.25, z), { t: "propXZ", id: p.id }, { glyph: "move", label: `Move ${PROP_INFO[p.type].label.toLowerCase()}`, color: C.move });
  }
}

export function highlightRect(world: World, s: Selection | null): [number, number, number, number] {
  if (s?.kind === "house") {
    const h = world.houses.get(s.id), v = h?.volumes[s.vi];
    if (h && v) {
      const b = houseBounds(h, v);
      return [b.x0 - 0.02, b.z0 - 0.02, b.x1 + 0.02, b.z1 + 0.02];
    }
  } else if (s?.kind === "prop") {
    const p = world.props.get(s.id);
    if (p) { const rr = propRadius(p); return [p.x - rr, p.z - rr, p.x + rr, p.z + rr]; }
  } else if (s?.kind === "node") {
    const n = world.nodes.get(s.id);
    if (n) { const rr = landingRadius(world, n); return [n.x - rr, n.z - rr, n.x + rr, n.z + rr]; }
  } else if (s?.kind === "edge") {
    const e = world.edges.get(s.id);
    const a = e && world.nodes.get(e.a), b = e && world.nodes.get(e.b);
    if (a && b) return [Math.min(a.x, b.x) - 0.3, Math.min(a.z, b.z) - 0.3, Math.max(a.x, b.x) + 0.3, Math.max(a.z, b.z) + 0.3];
  }
  return [-100, -100, -100, -100];
}
