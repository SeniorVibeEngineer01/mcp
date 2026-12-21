import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, validate } from "../src/model.js";
import { gait } from "../src/gait.js";
import { transition } from "../src/transition.js";
import { Renderer } from "../src/render.js";
import { motion } from "../src/motion.js";
import { distance } from "../src/timing.js";
import { joints } from "../src/limbs.js";
import { matchPhase } from "../src/stride.js";

export function runner() {
  const p = newProject({
    id: "runner",
    width: 64,
    height: 64,
    palette: { A: "fff000" },
    layers: [
      { name: "body", ops: ["box A 23 10 14 22"] },
      { name: "a", ops: [] },
      { name: "b", ops: [] },
    ],
  });
  const leg = {
    parent: "body",
    upper: 11,
    lower: 11,
    width: 3,
    colors: "AAAA",
    kind: "leg" as const,
    bend: "right" as const,
  };
  p.rig = { a: { ...leg, root: [29, 30] }, b: { ...leg, root: [31, 30] } };
  p.bones = { root: { pivot: [30, 30], layers: ["body"] } };
  const opt = { root: "root", groundY: 50, legs: ["a", "b"] };
  gait(p, "walk", { ...opt, action: "walk", frames: 16, ms: 60, advanceX: 1.3 });
  gait(p, "sprint", { ...opt, action: "run", frames: 12, ms: 50, advanceX: 2.4 });
  return p;
}
test("Phase matching rotates complete cycles and propagates exact signed per-step travel in both directions", () => {
  const p = runner(),
    sources = structuredClone(p);
  const spans = transition(p, "both", { from: "walk", to: "sprint", frames: 4, ms: 60, toRepeats: 2 });
  assert.equal(spans.frames, 48);
  const a = p.animations.both;
  assert.equal(a.ground!.stepsX!.length, 48);
  const start = spans.phase!.secondStart;
  assert.ok(start >= 0 && start < 12);
  for (let i = 0; i < 24; i++)
    assert.equal(
      a.ground!.stepsX![20 + i],
      distance(p.animations.sprint.ground, (start + i) % 12, ((start + i) % 12) + 1, 12),
    );
  const result = motion(new Renderer(() => p), p, "both")!;
  for (const k of ["a", "b"]) {
    assert.ok(result.checks[k].slip.checked > 10);
    assert.deepEqual(result.limbs[k].slip, []);
    assert.deepEqual(result.limbs[k].unreachable, []);
  }
  assert.deepEqual(p.animations.walk, sources.animations.walk);
  assert.deepEqual(p.animations.sprint, sources.animations.sprint);
  validate(p, () => p);
  const manual = transition(p, "manual", {
    from: "walk",
    to: "sprint",
    fromFrame: 4,
    toFrame: 3,
    loop: false,
  });
  assert.equal(manual.phase!.secondStart, 3);
  assert.equal(manual.frames, 5 + 4 + 9);
});
test("A missing input speed remains unknown after joining", () => {
  const p = runner();
  animate(p, "sprint", { ground: { y: 50 } });
  const joined = transition(p, "mix", { from: "walk", to: "sprint", frames: 2 });
  assert.equal(joined.phase!.speedKnown, false);
  assert.equal(p.animations.mix.ground!.stepsX, undefined);
});

test("phase selection follows the same physical pose under every cyclic shift of the destination", () => {
  const p = runner();
  const poses = (key: string) => {
    const a = p.animations[key];
    return a.durations.map((_, i) => ({ key, a, i, state: joints(p, key, i) }));
  };
  const from = poses("walk"),
    to = poses("sprint");
  const bridge = [50, 70, 100];
  for (const loop of [true, false]) {
    const expected = matchPhase(p, from, to, bridge, loop);
    for (let shift = 1; shift < to.length; shift++) {
      const rotated = to.slice(shift).concat(to.slice(0, shift));
      const start = matchPhase(p, from, rotated, bridge, loop);
      assert.equal(rotated[start].i, expected);
    }
  }
});
