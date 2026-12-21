import test from "node:test";
import assert from "node:assert/strict";
import { planTiming, times, travel, previewFrames } from "../src/timing.js";

const canvas = { width: 512, height: 512 };
test("plan fits duration and pixel budget without accumulating drift", () => {
  const plan = planTiming(canvas, { durationMs: 30057, fps: 25, advanceX: -1.5 });
  assert.equal(plan.frames, 68);
  assert.equal(plan.durationMs, 30060);
  assert.equal(
    plan.durations.reduce((a, b) => a + b),
    30060,
  );
  assert.ok(plan.durations.every((n) => n % 10 === 0 && n >= 20 && n <= 5000));
  assert.equal(
    plan.stepsX!.reduce((a, b) => a + b),
    -102,
  );
  assert.throws(() => planTiming(canvas, { durationMs: 340010 }), /budget/);
  assert.equal(planTiming(canvas, { durationMs: 800, frames: 13, gait: true }).frames, 14);
  assert.throws(() => times({ durationMs: 120, frames: 9 }, canvas), /Incompatible/);
  assert.throws(() => times({ durationMs: 120, ms: 40 }, canvas), /without/);
  assert.throws(() => times({ fps: 10 }, canvas), /requires/);
  assert.deepEqual(times({ durationMs: 100, frames: 3 }, canvas), [30, 40, 30]);
});
test("fractional stride is integral per frame across the loop", () => {
  for (const speed of [-1.25, 1.5, 0.3]) {
    const steps = Array.from({ length: 16 }, (_, i) => travel(speed, i, i + 1, 8));
    assert.deepEqual(steps.slice(0, 8), steps.slice(8));
    assert.equal(
      travel(speed, 7, 10, 8),
      steps.slice(7, 10).reduce((a, b) => a + b),
    );
  }
});
test("preview reports empty selections and can sample any clip length", () => {
  assert.throws(() => previewFrames("tiny", 2, [5, 6], true), /tiny.*0\.\.1/);
  assert.deepEqual(previewFrames("tiny", 1, ["first", "last"]).frames, [0]);
  assert.equal(previewFrames("long", 180).frames.at(-1), 179);
});
