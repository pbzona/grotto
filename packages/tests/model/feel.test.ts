import { test } from "node:test";
import assert from "node:assert/strict";
import { DirectionStack, FEEL, RefusalPulse, StreakClock, expBlend, resetFeel, stepVelocity } from "@grotto/game/feel.ts";

test("expBlend reaches the same smoothed value at 30, 60 and 144 fps", () => {
  const simulate = (fps: number) => {
    let pending = 1;
    const steps = Math.round(fps * 0.5);
    const dt = 0.5 / steps;
    for (let i = 0; i < steps; i++) pending -= pending * expBlend(FEEL.cameraOrbitSmoothRatePerSec, dt);
    return pending;
  };
  const r30 = simulate(30), r60 = simulate(60), r144 = simulate(144);
  assert.ok(Math.abs(r30 - r60) < 1e-9, `30 vs 60 fps drifted: ${r30} vs ${r60}`);
  assert.ok(Math.abs(r60 - r144) < 1e-9, `60 vs 144 fps drifted: ${r60} vs ${r144}`);
});

test("DirectionStack obeys newest-direction-wins and falls back on release", () => {
  const s = new DirectionStack();
  const neg = ["KeyA"], pos = ["KeyD"];
  s.press("KeyA");
  assert.equal(s.axis(neg, pos, true), -1);
  // Press opposite key while first is still held -> newest direction wins.
  s.press("KeyD");
  assert.equal(s.axis(neg, pos, true), 1);
  // With the switch off, opposing keys cancel to zero.
  assert.equal(s.axis(neg, pos, false), 0);
  // Releasing the newer key immediately falls back to the still-held older key.
  s.release("KeyD");
  assert.equal(s.axis(neg, pos, true), -1);
  // Clear (blur / Cmd chord) zeroes everything.
  s.clear();
  assert.equal(s.axis(neg, pos, true), 0);
});

test("stepVelocity accelerates, stops faster, turns fastest, and stays consistent across 30/60/144 fps", () => {
  const timeToTarget = (fps: number, from: number, to: number) => {
    let v = from, elapsed = 0;
    const dt = 1 / fps;
    while (v !== to && elapsed < 1) {
      v = stepVelocity(v, to, dt, FEEL.panAccelSec, FEEL.panDecelSec, FEEL.panTurnMultiplier);
      elapsed += dt;
    }
    return elapsed;
  };
  const accel60 = timeToTarget(60, 0, 1);
  const decel60 = timeToTarget(60, 1, 0);
  assert.ok(decel60 < accel60, `stop (${decel60.toFixed(3)}s) should be quicker than start (${accel60.toFixed(3)}s)`);

  // Turnaround (1 -> 0 while target is -1) uses turnMultiplier so it crosses 0 faster than normal decel.
  const vTurn = stepVelocity(1, -1, 0.02, 0.08, 0.08, 2);
  const vStop = stepVelocity(1, 0, 0.02, 0.08, 0.08, 2);
  assert.ok(vTurn < vStop, `turn step (${vTurn}) should reverse faster than plain stop (${vStop})`);

  // Reaching full speed takes ~panAccelSec regardless of 30, 60, or 144 fps.
  for (const fps of [30, 60, 144]) {
    const t = timeToTarget(fps, 0, 1);
    assert.ok(Math.abs(t - FEEL.panAccelSec) <= 1 / fps + 1e-6, `${fps}fps accel took ${t}s vs ${FEEL.panAccelSec}s`);
  }
});

test("StreakClock increments inside the window, resets just outside, caps at maxSteps, and clears on reset", () => {
  const sc = new StreakClock();
  assert.equal(sc.hit(1000, 1000, 3), 0);
  assert.equal(sc.hit(1999, 1000, 3), 1); // just inside window
  assert.equal(sc.hit(2500, 1000, 3), 2);
  assert.equal(sc.hit(3000, 1000, 3), 3);
  assert.equal(sc.hit(3200, 1000, 3), 3); // capped at maxSteps
  assert.equal(sc.hit(4201, 1000, 3), 0); // just outside window -> reset
  sc.hit(4500, 1000, 3);
  sc.reset();
  assert.equal(sc.hit(4600, 1000, 3), 0); // reset clears active streak
});

test("RefusalPulse respects cooldown, decays inside duration, and zeroes after duration or clear", () => {
  const rp = new RefusalPulse();
  assert.equal(rp.trigger(100, 140, 90), true);
  assert.equal(rp.trigger(189, 140, 90), false); // just inside cooldown
  assert.ok(rp.amount(100) === 1);
  assert.ok(rp.amount(239) > 0);                 // just inside duration
  assert.equal(rp.amount(240), 0);               // at expiry
  assert.equal(rp.trigger(190, 140, 90), true);  // just outside cooldown
  rp.clear();
  assert.equal(rp.amount(200), 0);
});

test("FEEL switches and resetFeel restore defaults", () => {
  FEEL.switches.verbSounds = false;
  FEEL.handlePickScale = 2.0;
  resetFeel();
  assert.equal(FEEL.switches.verbSounds, true);
  assert.equal(FEEL.handlePickScale, 1.38);
});
