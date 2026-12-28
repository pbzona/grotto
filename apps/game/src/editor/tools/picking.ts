import * as THREE from "three/webgpu";
import type { App } from "../app.ts";
import type { HandleLayer } from "../handles.ts";
import { N, WATER_Y, type World } from "../../model/world.ts";
import { hullAccess } from "../../model/hull-access.ts";
import { deckHit } from "../../model/walk-profile.ts";
import type { Villager, Villagers } from "../../model/villagers.ts";
import { EYE_HEIGHT, figureScale } from "../../scene/life.ts";
import { FEEL } from "../../feel.ts";
import type { Selection } from "./types.ts";

export function planeHit(ray: THREE.Ray, y: number): THREE.Vector3 | null {
  if (Math.abs(ray.direction.y) < 1e-4) return null;
  const t = (y - ray.origin.y) / ray.direction.y;
  return t > 0 ? ray.at(t, new THREE.Vector3()) : null;
}

/** Where a pointer lands for placing things: the terrain, or the sea surface over water. */
export function surfaceHit(app: App, ray: THREE.Ray): THREE.Vector3 | null {
  const g = app.d.terrain.raycast(ray);
  const p = planeHit(ray, WATER_Y);
  if (p && p.x >= 0 && p.z >= 0 && p.x <= N && p.z <= N && (!g || g.y < WATER_Y)) return p;
  return g;
}

/** Where a pointer lands for standing a prop: the boards of a walkway under it, else the terrain or the sea. */
export function standingHit(app: App, ray: THREE.Ray): THREE.Vector3 | null {
  const s = surfaceHit(app, ray);
  const d = deckHit(app.world, ray.origin, ray.direction);
  return d && (!s || d.t < s.distanceTo(ray.origin)) ? new THREE.Vector3(d.x, d.y, d.z) : s;
}

/** Aim at the raised stair, not the water a low camera sees behind it. */
export function boardingHit(world: World, ray: THREE.Ray): THREE.Vector3 | null {
  for (const p of world.props.values()) if (p.type === "hull") {
    const { landing } = hullAccess(world, p), hit = planeHit(ray, landing.y);
    if (hit && Math.hypot(hit.x - landing.x, hit.z - landing.z) < 0.48)
      return new THREE.Vector3(landing.x, landing.y, landing.z);
  }
  return null;
}

export function ownerToSel(owner: string): Selection | null {
  const [k, a, b] = owner.split(":");
  if (k === "h") return { kind: "house", id: a, vi: +b || 0 };
  if (k === "w" && a === "n") return { kind: "node", id: b };
  if (k === "w" && a === "e") return { kind: "edge", id: b };
  if (k === "p") return { kind: "prop", id: a };
  return null;
}

export function pickStructure(app: App, raycaster: THREE.Raycaster): { owner: string; point: THREE.Vector3; normal: THREE.Vector3 } | null {
  for (const b of app.boats) b.mesh.updateMatrixWorld();
  const objs: THREE.Object3D[] = [app.structures, ...app.boats.map(b => b.mesh)];
  const hits = raycaster.intersectObjects(objs, false);
  const g = app.d.terrain.raycast(raycaster.ray);
  for (const h of hits) {
    if (g && g.distanceTo(raycaster.ray.origin) < h.distance - 0.05) return null;
    const ud = (h.object as THREE.Mesh).userData;
    const owner = ud.owners?.[ud.triOwner?.[h.faceIndex ?? -1]];
    if (!owner || owner === "strings" || owner === "scatter") continue;
    return { owner, point: h.point.clone(), normal: h.face?.normal.clone() ?? new THREE.Vector3(0, 1, 0) };
  }
  return null;
}

/** A few pixels of tolerance keep distant, moving figures clickable. */
export function pickResident(app: App, dom: HTMLElement, villagers: Villagers, ray: THREE.Ray, obstacle?: THREE.Vector3): Villager | null {
  const camera = app.d.camera;
  const pixel = 2 * Math.tan(camera.fov * Math.PI / 360) / dom.clientHeight;
  const foot = new THREE.Vector3(), head = new THREE.Vector3(), hit = new THREE.Vector3();
  let nearest = (obstacle ?? app.d.terrain.raycast(ray))?.distanceTo(ray.origin) ?? Infinity;
  let found: Villager | null = null;
  for (const v of villagers.people) {
    if (v.gone || v.vis < 0.5) continue;
    foot.set(v.x, v.y + 0.12, v.z);
    head.set(v.x, v.y + EYE_HEIGHT * figureScale(v.seed) * v.vis, v.z);
    const d2 = ray.distanceSqToSegment(foot, head, hit);
    const distance = hit.distanceTo(ray.origin);
    if (distance < nearest && d2 < (0.13 + Math.min(0.16, pixel * distance * 3)) ** 2) {
      nearest = distance; found = v;
    }
  }
  return found;
}

/** The handle under the pointer (with forgiving pickup tolerance), unless something stands in front of it. */
export function pickHandle(app: App, raycaster: THREE.Raycaster, layer: HandleLayer, onFrame: () => void): THREE.Object3D | null {
  const hs = layer.handles; if (!hs.length) return null;
  onFrame(); layer.group.updateMatrixWorld(true);
  let target: THREE.Object3D | null = null;
  let hitDist = Infinity;
  const hit = raycaster.intersectObjects(hs, false)[0];
  if (hit) {
    target = hit.object;
    hitDist = hit.distance;
  } else if (FEEL.switches.forgivingHandles && FEEL.handlePickScale > 1) {
    // Direct hits always win; near-misses within handlePickScale of the disc radius still grab cleanly.
    const ray = raycaster.ray;
    let bestNorm = Infinity;
    for (const h of hs) {
      const dist = ray.origin.distanceTo(h.position);
      const radius = Math.max(h.scale.x, h.scale.z) * FEEL.handlePickScale;
      const d = ray.distanceToPoint(h.position);
      if (d <= radius) {
        const norm = d / Math.max(1e-4, radius);
        if (norm < bestNorm) { bestNorm = norm; target = h; hitDist = dist; }
      }
    }
  }
  if (!target) return null;
  const g = app.d.terrain.raycast(raycaster.ray);
  if (g && g.distanceTo(raycaster.ray.origin) < hitDist) return null;
  const wall = raycaster.intersectObject(app.structures, false)[0];
  // a post just in front of the disc (its own walkway's end post, say) shouldn't swallow the click
  if (wall && wall.distance < hitDist - target.scale.x) return null;
  return target;
}
