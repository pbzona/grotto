import { test } from "node:test";
import assert from "node:assert/strict";
import { World, N, type ShopType } from "@grotto/game/model/world.ts";
import { isShop } from "@grotto/game/model/shop-rules.ts";
import { COVES, carveCove, type CoveKind } from "@grotto/game/model/coves.ts";
import { seedCove, seedStarter } from "@grotto/game/model/seed.ts";
import { WorldOps } from "@grotto/game/model/world-ops.ts";
import { villagerHomes } from "@grotto/game/model/house-model.ts";
import { fitLandmark, landmarkClash } from "@grotto/game/model/placement.ts";
import { route, villagerVisits } from "@grotto/game/model/villagers.ts";

const fnv = (a: Uint8Array) => { let h = 2166136261; for (const b of a) { h ^= b; h = Math.imul(h, 16777619); } return h >>> 0; };
const make = (kind: CoveKind, seed: number) => { const w = new World(); carveCove(w, kind, seed); return w; };

test("the classic cove at seed 0 is unchanged", () => {
  const w = make("classic", 0), d = new World(); carveCove(d);
  assert.equal(fnv(w.heights), CLASSIC_HEIGHTS);
  assert.equal(fnv(w.paint), CLASSIC_PAINT);
  assert.deepEqual(d.heights, w.heights);
});

test("presets are deterministic per seed and vary between seeds", () => {
  for (const { kind } of COVES) {
    assert.deepEqual(make(kind, 42).heights, make(kind, 42).heights, kind);
    assert.notDeepEqual(make(kind, 42).heights, make(kind, 43).heights, kind);
  }
});

test("every preset reaches the sea, has a beach and room to build", () => {
  for (const { kind } of COVES) for (let seed = 0; seed < 25; seed++) {
    const w = make(kind, seed);
    let water = 0, beach = 0, buildable = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const l = w.level(i, j);
      if (l <= 5) water++; else if (l === 6) beach++;
      if (l >= 6 && l <= 14) buildable++; // low land where houses, walks and palms go
    }
    const tag = `${kind}#${seed}`;
    assert.ok(water > N * N * 0.12 && water < N * N * 0.8, `${tag} water ${water}`);
    assert.ok(beach >= 15, `${tag} beach ${beach}`);
    assert.ok(buildable >= 200, `${tag} buildable ${buildable}`);
    // open water along the south edge so boats have somewhere to go
    let south = 0; for (let i = 0; i < N; i++) if (w.level(i, N - 1) <= 5) south++;
    assert.ok(south >= 8, `${tag} south ${south}`);
  }
});

// Probe actual placements, not repeated cursor hits that snap to the same stretch of bank.
function openSites(w: World, type: ShopType) {
  const found: { x: number; z: number }[] = [];
  for (let z = 3; z <= N - 3; z++) for (let x = 3; x <= N - 3; x++) {
    if (found.some(p => Math.hypot(p.x - x, p.z - z) < 6)) continue;
    const fit = fitLandmark(w, type, x, z, 0.36, {}, false, "ghost", undefined, true);
    if (fit.ok) found.push(fit);
    if (found.length === 3) return found;
  }
  return found;
}

function checkShore(w: World, tag: string) {
  for (const type of ["netYard", "bathhouse", "storehouse", "boatyard"] as const) {
    const sites = openSites(w, type);
    assert.equal(sites.length, 3, `${tag}: only ${sites.length} distinct ${type} sites`);
  }
}

test("starter keeps one working market and leaves separate sites for new waterfront shops", () => {
  const w = new World(); seedStarter(new WorldOps(w));
  const shops = [...w.props.values()].filter(p => isShop(p.type));
  assert.deepEqual(shops.map(p => p.type), ["market"]);
  assert.equal(landmarkClash(w, shops[0]), null);
  assert.ok(villagerVisits(w).some(v => v.id === shops[0].id));
  checkShore(w, "starter");
});

for (const { kind } of COVES) test(`${kind} starts small with open shore and shallows`, () => {
  for (const seed of [5, 12]) {
    const w = make(kind, seed), tag = `${kind}#${seed}`;
    seedCove(new WorldOps(w), seed);
    assert.equal(w.houses.size, 3, tag);
    assert.ok([...w.houses.values()].some(h => h.frame?.rot), `${tag}: stilt homes follow individual bearings`);
    const homes = villagerHomes(w), pier = [...w.nodes.values()].find(n => n.pad > 0);
    assert.equal(homes.length, w.houses.size, tag);
    assert.ok(pier && homes.every(h => route(w, h.node, pier.id)), tag);
    assert.ok(![...w.props.values()].some(p => isShop(p.type)), tag);
    checkShore(w, tag);
  }
});

const CLASSIC_HEIGHTS = 2791243704, CLASSIC_PAINT = 3935127261; // pinned from the 54-cell starter harbour
