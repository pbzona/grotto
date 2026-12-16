import { test } from "node:test";
import assert from "node:assert/strict";
import { World, DECK_Y, WATER_Y, type WalkNode } from "@grotto/game/model/world.ts";
import { deckAt, deckHit } from "@grotto/game/model/walk-profile.ts";

/** Open water with a pier from (10,20) to (16,20) that ends in a square platform, and a ramp climbing east from it. */
function harbour() {
  const w = new World(); w.heights.fill(0);
  const node = (id: string, x: number, z: number, y = DECK_Y, pad = 0) => { const n: WalkNode = { id, x, z, y, pad }; w.nodes.set(id, n); return n; };
  const edge = (id: string, a: string, b: string, style: "deck" | "rope" = "deck") => w.edges.set(id, { id, a, b, width: 1.1, style, rail: false });
  node("a", 10, 20); node("b", 16, 20, DECK_Y, 1.2); edge("pier", "a", "b");
  node("c", 22, 20, DECK_Y + 1.5); edge("ramp", "b", "c");
  return w;
}
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

test("decks cover the boards a walkway shows and nothing beyond them", () => {
  const w = harbour();
  assert.ok(w.height(13, 20) < WATER_Y - 1, "the harbour is open water");
  // along the pier, out to the edge of its boards and no further
  assert.ok(near(deckAt(w, 13, 20), DECK_Y));
  assert.ok(near(deckAt(w, 13, 20.5), DECK_Y));
  assert.equal(deckAt(w, 13, 20.6), -Infinity);
  // a square platform is deck into its corners
  assert.ok(near(deckAt(w, 17.1, 21.1), DECK_Y));
  assert.ok(near(deckAt(w, 14.9, 18.9), DECK_Y));
  assert.equal(deckAt(w, 16, 21.3), -Infinity);
  // no boards hang in the air past the end of a pier
  assert.equal(deckAt(w, 9.7, 20), -Infinity);
  assert.ok(near(deckAt(w, 10.1, 20), DECK_Y));
  // a ramp carries things at its own slope
  assert.ok(near(deckAt(w, 20, 20), DECK_Y + 1.5 * (4 / 6)));
});

test("rope bridges and stairs are not somewhere to stand things", () => {
  const w = harbour();
  w.edges.get("pier")!.style = "rope";
  assert.equal(deckAt(w, 13, 20), -Infinity);
  w.edges.get("pier")!.style = "deck";
  w.nodes.get("c")!.y = DECK_Y + 4;
  assert.equal(deckAt(w, 20, 20), -Infinity);
});

test("a ray lands on the boards under it, not on the sea behind them", () => {
  const w = harbour();
  const aim = (from: [number, number, number], to: [number, number, number]) => {
    const d = to.map((v, i) => v - from[i]), l = Math.hypot(...d);
    return deckHit(w, { x: from[0], y: from[1], z: from[2] }, { x: d[0] / l, y: d[1] / l, z: d[2] / l });
  };
  // looking across the pier at the far edge of its boards
  const eye: [number, number, number] = [13, 6, 28];
  const hit = aim(eye, [13, DECK_Y, 19.6])!;
  assert.ok(hit && near(hit.x, 13, 1e-4) && near(hit.z, 19.6, 1e-4) && near(hit.y, DECK_Y, 1e-4));
  assert.ok(near(deckAt(w, hit.x, hit.z), hit.y, 1e-4), "what stands there stands at the height the ray found");
  // the same ray carried on to the sea would have left the pier
  const sea = 19.6 - (DECK_Y - WATER_Y) * (28 - 19.6) / (6 - DECK_Y);
  assert.equal(deckAt(w, 13, sea), -Infinity);
  // the nearest boards win where a ray crosses two pieces
  const corner = aim([18.5, 5, 23], [17.1, DECK_Y, 21.1])!;
  assert.ok(near(corner.x, 17.1, 1e-4) && near(corner.z, 21.1, 1e-4));
  // on a ramp the hit is on the slope
  const slope = aim([20, 8, 26], [20, DECK_Y + 1, 20.2])!;
  assert.ok(near(slope.y, deckAt(w, slope.x, slope.z), 1e-4) && near(slope.z, 20.2, 1e-4));
  // open water beside the pier, and the underside of the boards, are not hits
  assert.equal(aim(eye, [13, WATER_Y, 22]), null);
  assert.equal(aim([13, -1, 24], [13, DECK_Y, 20]), null);
});
