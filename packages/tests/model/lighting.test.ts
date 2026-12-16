import { test } from "node:test";
import assert from "node:assert/strict";
import { LightMap, skyAt } from "@grotto/game/scene/lighting.ts";

test("lighting: the shadow direction stays continuous through both handoffs and midnight", () => {
  const sky = skyAt(0), previous = sky.dir.clone();
  for (let minute = 1; minute <= 24 * 60; minute++) {
    skyAt(minute / 60, sky);
    assert.ok(Math.abs(sky.dir.length() - 1) < 1e-10 && sky.dir.y > 0);
    assert.ok(previous.angleTo(sky.dir) < 0.05, `direction jumped at minute ${minute}`);
    assert.ok(sky.night >= 0 && sky.night <= 1);
    previous.copy(sky.dir);
  }
  assert.deepEqual(sky, skyAt(0));
  assert.deepEqual(skyAt(-1), skyAt(23));
  assert.ok(skyAt(6).dir.x > 0.8 && skyAt(19).dir.x < -0.8);
});

test("lighting: warm low sun gives way to a cool moon and full lamp light", () => {
  const noon = skyAt(12), midnight = skyAt(0);
  assert.equal(noon.night, 0);
  assert.equal(midnight.night, 1);
  assert.ok(midnight.sun.b > midnight.sun.r && midnight.sunI < noon.sunI);
  for (const h of [6.5, 18.5]) {
    const golden = skyAt(h);
    assert.ok(golden.sun.r > 2 * golden.sun.g && golden.sun.g > golden.sun.b);
    assert.ok(golden.dir.y < noon.dir.y && golden.sunI > midnight.sunI);
    assert.ok(golden.night > 0 && golden.night < 1);
  }
});

test("lighting: dock lanterns cast broad bounded pools and retain detail where they overlap", () => {
  const map = new LightMap(), center = 12;
  const x = (center + 0.5) / LightMap.RES;
  const lamp = { x, z: x, r: 3, i: 0.85 };
  const sample = (distance: number) => map.data[4 * (center * map.size + center + distance * LightMap.RES)];
  map.update([lamp]);
  const peak = sample(0);
  assert.ok(peak > sample(1) && sample(1) > 0.5 * peak);
  assert.ok(sample(1) > sample(2) && sample(2) > 0);
  assert.equal(sample(3), 0);
  map.update([lamp, lamp]);
  assert.ok(sample(0) > peak && sample(0) < 255);
  map.update([]);
  assert.equal(sample(0), 0);
});
