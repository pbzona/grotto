import { test } from "node:test";
import assert from "node:assert/strict";
import { dialHour, wrapHour } from "@grotto/game/editor/ui/dial.ts";

test("time dial: every pointer angle rounds to five minutes inside [0, 24)", () => {
  for (let i = 0; i <= 36000; i++) {
    const angle = -Math.PI + (i / 36000) * 2 * Math.PI;
    const hour = dialHour(angle);
    assert.ok(hour >= 0 && hour < 24, `angle ${angle} gave hour ${hour}`);
    assert.ok(Math.abs(hour * 20 - Math.round(hour * 20)) < 1e-9, `angle ${angle} gave ${hour}`);
  }
  assert.equal(dialHour(0), 12);
  assert.equal(dialHour(Math.PI), 0);
  assert.equal(dialHour(Math.PI - 0.002), 0);
  assert.equal(dialHour(-0.002), 12);
});

test("time dial: saved hours wrap into range and non-finite values fall back to midnight", () => {
  assert.equal(wrapHour(24), 0);
  assert.equal(wrapHour(23.95), 23.95);
  assert.equal(wrapHour(-0.25), 23.75);
  assert.equal(wrapHour(49.5), 1.5);
  assert.equal(wrapHour(Number.NaN), 0);
  assert.equal(wrapHour(Infinity), 0);
});
