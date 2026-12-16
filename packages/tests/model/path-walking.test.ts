import assert from "node:assert/strict";
import { test } from "node:test";
import { World, type WalkStyle } from "@grotto/game/model/world.ts";
import { Villagers, walkGraph } from "@grotto/game/model/villagers.ts";

/** A rising run between two right-angle corners, with a flat approach at either end. */
function crossing(rise: number, style: WalkStyle) {
  const w = new World();
  for (const [id, x, y, z] of [["a", 10, 3, 8], ["b", 10, 3, 10], ["c", 14, 3 + rise, 10], ["d", 14, 3 + rise, 12]] as const) {
    w.nodes.set(id, { id, x, y, z, pad: 0 });
  }
  for (const [a, b] of [["a", "b"], ["b", "c"], ["c", "d"]]) {
    w.edges.set(a + b, { id: a + b, a, b, width: 1.1, style, rail: false });
  }
  const people = new Villagers(), home = [{ house: "h", node: "a", seed: 2, size: 1 }];
  // Supply landing trims without loading geometry or Three in the model tests.
  const graph = walkGraph(w, (_e, a, b) => ({
    steps: Math.abs(rise) === 2 ? 10 : 0,
    yAt: d => a.y + (b.y - a.y) * Math.max(0, Math.min(1, (d - 0.54) / 2.92)),
  }));
  people.sync(graph, home);
  const person = people.people[0];
  function at(d: number, reverse = false) {
    person.phase = "walk"; person.speed = 0;
    person.from = reverse ? "c" : "b";
    person.path = [reverse ? "b" : "c"];
    person.d = reverse ? 4 - d : d;
    people.update(graph, 0.1);
    return person.y;
  }
  return { w, people, home, person, at };
}

const close = (y: number, expected: number) => assert.ok(Math.abs(y - expected) < 1e-6, `${y} expected ${expected}`);

for (const style of ["deck", "path"] as const) {
  test(`${style}: level landings and the higher end of each stair tread in both directions`, () => {
    const { at } = crossing(2, style);
    for (const reverse of [false, true]) {
      close(at(0.32, reverse), 3);
      close(at(3.7, reverse), 5);
      for (let i = 0; i < 10; i++) {
        close(at(0.54 + (i + 0.5) * 2.92 / 10, reverse), 3 + 0.2 * (i + 1));
      }
    }
  });

  test(`${style}: pitched runs use the trimmed surface, not the post-to-post slope`, () => {
    const { at } = crossing(-1, style);
    for (const reverse of [false, true]) {
      close(at(0.3, reverse), 3);
      close(at(1.27, reverse), 2.75);
      close(at(3.8, reverse), 2);
    }
  });
}

test("an idle walker follows a moved landing on resync", () => {
  const { w, people, home, person } = crossing(1, "deck");
  person.phase = "idle"; person.from = "b";
  w.nodes.set("b", { ...w.nodes.get("b")!, x: 11, y: 3.2 });
  people.sync(walkGraph(w), home);
  assert.deepEqual([person.x, person.y, person.z], [11, 3.2, 10]);
});
