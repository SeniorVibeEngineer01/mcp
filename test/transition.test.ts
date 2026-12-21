import test from "node:test";
import assert from "node:assert/strict";
import { animate, clip, newProject, validate, projectSchema } from "../src/model.js";
import { joints } from "../src/limbs.js";
import { transition } from "../src/transition.js";
import { Renderer } from "../src/render.js";

function sprite() {
  const p = newProject({
    id: "star",
    width: 32,
    height: 32,
    palette: { A: "eebc19", B: "4a1524" },
    layers: [
      { name: "light", pivot: [8, 8], ops: ["dot A 8 8 8 9"] },
      { name: "spark", ops: ["dot B 2 2"], onlyIn: ["flash"] },
    ],
  });
  animate(p, "glow", {
    durations: [40, 100],
    tracks: {
      light: [
        [0, 0],
        [1, 1, 170],
      ],
    },
    cels: { "1": ["dot A 1 1"] },
  });
  animate(p, "flash", {
    durations: [80, 50],
    tracks: { light: [[7, 1, -170], false] },
    layerCels: { spark: { "1": ["dot B 3 3"] } },
  });
  return p;
}

test("Opposite wrist targets arc around a moving shoulder in both directions", () => {
  const p = newProject({
    id: "arm",
    width: 32,
    height: 32,
    palette: { A: "d9c6a9" },
    layers: [
      { name: "body", ops: ["box A 10 5 7 11"] },
      { name: "arm", ops: [] },
    ],
  });
  p.rig = {
    arm: {
      root: [14, 12],
      parent: "body",
      kind: "arm",
      upper: 5,
      lower: 5,
      bend: "left",
      width: 3,
      colors: "AAAA",
    },
  };
  animate(p, "left", { durations: [80], targets: { arm: [[6, 12]] } });
  animate(p, "right", { durations: [80], tracks: { body: [[2, 0]] }, targets: { arm: [[24, 12]] } });
  transition(p, "reach", { from: "left", to: "right", frames: 5, ms: 80 });
  for (let i = 0; i < 12; i++) {
    const arm = joints(p, "reach", i).limbs.get("arm")!;
    assert.ok(Math.hypot(arm.end[0] - arm.root[0], arm.end[1] - arm.root[1]) >= 7);
    assert.equal(arm.miss, 0);
    if (i === 3 || i === 9) assert.deepEqual(arm.end, [15, 20]);
  }
});

test("Transition is editable, takes the short arc and keeps original cels and visibility", () => {
  const p = sprite(),
    source = structuredClone(p);
  const spans = transition(p, "cycle", { from: "glow", to: "flash", frames: 1, ms: 100, easing: "linear" });
  assert.deepEqual(spans, { frames: 6, durationMs: 470, firstBlend: 2, secondClip: 3, returnBlend: 5 });
  const a = clip(p, "cycle");
  assert.deepEqual(a.tracks.light[2], [4, 1, 180]);
  assert.deepEqual(a.cels, { "1": ["dot A 1 1"] });
  assert.deepEqual(a.layerCels?.spark, { "4": ["dot B 3 3"] });
  validate(projectSchema.parse(p), () => p);
  const r = new Renderer(() => p);
  for (const [k, i] of [
    ["glow", 0],
    ["flash", 3],
  ] as const)
    for (let f = 0; f < 2; f++) assert.deepEqual(r.frame(p, k, f).data, r.frame(p, "cycle", f + i).data);
  assert.deepEqual(p.animations.glow, source.animations.glow);
  assert.deepEqual(p.animations.flash, source.animations.flash);
  p.animations.flash.layerCels!.spark[1].push("dot A 4 4");
  assert.equal(a.layerCels?.spark[4].length, 1);
});

test("Cuts, in-between timing and invalid transition requests", () => {
  const p = sprite(),
    opts = {
      from: "glow",
      to: "flash",
      bridgeOnly: true,
      fromFrame: 0,
      toFrame: 1,
      durationMs: 230,
      frames: 3,
    };
  assert.equal(transition(p, "blend", opts).frames, 5);
  assert.deepEqual(p.animations.blend.durations, [40, 80, 70, 80, 50]);
  assert.throws(() => transition(p, "blend", opts), /name/);
  assert.throws(() => transition(p, "glow", { ...opts, replace: true }), /name/);
  assert.throws(() => transition(p, "bad", { ...opts, fromFrame: 2 }), /outside/);
  assert.throws(() => transition(p, "bad", { from: "glow", to: "flash", frames: 90 }), /budget/);
  p.animations.flash.actors = [{ project: "other", animation: "base", x: 0, y: 0 }];
  assert.throws(() => transition(p, "bad", opts), /sprite/);
  assert.ok(!p.animations.bad);
});

test("Bone transitions preserve planted targets and interpolate FK controls and the return", () => {
  const p = newProject({
    id: "figure",
    width: 32,
    height: 32,
    palette: { A: "d9c6a9" },
    layers: [
      { name: "body", ops: ["box A 10 5 7 11"] },
      { name: "leg", ops: [] },
      { name: "arm", ops: [] },
    ],
  });
  const l = { parent: "body", upper: 6, lower: 6, width: 3, colors: "AAAA" };
  p.rig = {
    leg: { ...l, root: [13, 15], bend: "right", kind: "leg" },
    arm: { ...l, root: [13, 7], bend: "left", kind: "arm" },
  };
  p.bones = { root: { pivot: [13, 15], layers: ["body"] } };
  for (const [k, d] of [
    ["idle", 0],
    ["reach", 4],
  ] as const)
    animate(p, k, {
      durations: [80, 80],
      ground: { y: 27, advanceX: 0 },
      keys: {
        bones: { root: [[0, d, 0]] },
        fk: { arm: [[0, d * 10, 60]] },
        ik: { leg: [[0, 12, 23]] },
        locks: { leg: [{ start: 0, end: 1, x: 13 }] },
      },
    });
  transition(p, "move", { from: "idle", to: "reach", frames: 3, ms: 80 });
  validate(projectSchema.parse(p), () => p);
  const a = p.animations.move;
  assert.deepEqual(a.keys?.bones?.root[3], [3, 2, 0, 0]);
  assert.deepEqual(a.keys?.fk?.arm[3], [3, 20, 60, 0]);
  assert.deepEqual(a.keys?.fk?.arm[8], [8, 20, 60, 0]);
  for (let i = 0; i < 10; i++) assert.deepEqual(joints(p, "move", i).limbs.get("leg")!.end, [13, 26]);
  animate(p, "legacy", {
    durations: [80],
    targets: { arm: [[21, 13]], leg: [[15, 26]] },
    ground: { y: 27, advanceX: 0 },
  });
  transition(p, "mixed", { from: "idle", to: "legacy", loop: false, frames: 3, ms: 80 });
  assert.ok(p.animations.mixed.keys?.ik?.arm);
  assert.ok(joints(p, "mixed", 3).limbs.get("leg")!.end[1] < 26);
  assert.deepEqual(joints(p, "mixed", 5).limbs.get("leg")!.end, [15, 26]);
});
