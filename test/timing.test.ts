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

test("A timing plan is optimal among all legal frame counts and every prefix stays on beat", () => {
  // Enumerate feasible counts from the public limits, without using the planner's bounds.
  const canvases = [canvas, { width: 320, height: 320 }, { width: 48, height: 64 }];
  const lengths = [20, 24, 115, 119, 125, 255, 999, 3005, 4999, 5005, 30057, 300000, 340005, 900000];
  for (const size of canvases)
    for (const gait of [true, false])
      for (const durationMs of lengths) {
        const total = Math.floor((durationMs + 5) / 10) * 10;
        const legal = [];
        for (let n = 1; n <= 180; n++) {
          if (gait && (n < 6 || n > 60 || n % 2)) continue;
          if (n * size.width * size.height > 18_000_000) continue;
          if (20 * n <= total && total <= 5000 * n) legal.push(n);
        }
        for (const fps of [0.2, 12, 23.976, 50, 1000]) {
          const request = { gait, durationMs, fps };
          const context = JSON.stringify({ ...size, ...request });
          if (!legal.length) {
            assert.throws(() => planTiming(size, request), /budget/, context);
            continue;
          }
          const plan = planTiming(size, request);
          const error = (n: number) => Math.abs(1000 * n - total * fps);
          assert.ok(legal.includes(plan.frames), context);
          assert.ok(
            legal.every((n) => error(plan.frames) <= error(n) + 1e-8),
            context,
          );
          assert.equal(plan.durations.length, plan.frames, context);
          let elapsed = 0;
          for (const [i, ms] of plan.durations.entries()) {
            assert.ok(ms >= 20 && ms <= 5000 && ms % 10 === 0, context);
            elapsed += ms;
            // Compare in integer units, including half-tick ties.
            assert.ok(
              Math.abs(elapsed * plan.frames - total * (i + 1)) <= 5 * plan.frames,
              context + " prefix " + (i + 1),
            );
          }
          assert.equal(elapsed, total, context);
        }
      }
});
