import assert from "node:assert/strict";
import test from "node:test";
import { sample } from "../src/bones.js";
import { joints, forward, solve } from "../src/limbs.js";
import { motion } from "../src/motion.js";
import { Renderer } from "../src/render.js";
import { animate, newProject, validate, type Project } from "../src/model.js";
import { rgba } from "../src/pixels.js";

function puppet(): Project {
  const p = newProject({
    id: "puppet",
    width: 48,
    height: 48,
    palette: { A: "272341", B: "b75139", C: "ffc867", D: "fff1bd" },
    layers: [
      { name: "trunk", ops: ["box B 18 12 7 11"] },
      { name: "head", ops: ["box C 19 8 5 5"] },
      { name: "hair", ops: ["dot D 21 9 21 10"] },
      { name: "foot", ops: [] },
      { name: "hand", ops: [] },
    ],
  });
  p.bones = {
    root: { pivot: [21, 21] },
    chest: { pivot: [21, 21], parent: "root", layers: ["trunk"] },
    neck: { pivot: [21, 12], parent: "chest", layers: ["head"] },
    braid: { pivot: [21, 9], parent: "neck", layers: ["hair"], lag: 1 },
  };
  const base = { parent: "trunk", width: 3, colors: "ABCD", upper: 6, lower: 6 };
  p.rig = {
    foot: { ...base, kind: "leg", root: [21, 21], bend: "right", tip: "AAA/ABC/AAA" },
    hand: { ...base, kind: "arm", root: [21, 15], bend: "left" },
  };
  p.animations.base.targets = { foot: [[21, 32]], hand: [[23, 25]] };
  return p;
}

test("uneven timing, shortest arc and sparse keys interpolate across the loop", () => {
  const d = [20, 60, 40, 40],
    k = [
      [0, 0, 0, 170],
      [2, 8, 4, -170],
    ];
  assert.deepEqual(sample(d, 1, k), [2, 1, 175]);
  assert.deepEqual(sample(d, 3, k), [4, 2, -180]);
  assert.deepEqual(sample(d, 1, k, "step"), [0, 0, 170]);
  assert.equal(sample(d, 1, k, "smooth")[0], 1);
  assert.deepEqual(
    sample(d, 0, [
      [1, 6, 9],
      [3, 0, 0],
    ]),
    [4, 6, 0],
  );
  assert.deepEqual(sample(d, 0, [[2, 1, 2]]), [1, 2, 0]);
});

test("nested bones transform their layers and shoulders, secondary motion keeps its pivot attached", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  const pristine = r.frame(p).data;
  animate(p, "turn", {
    durations: [80, 80],
    keys: {
      bones: {
        root: [[0, 1, 0]],
        chest: [
          [0, 0, 0, 0],
          [1, 0, 0, 90],
        ],
      },
    },
  });
  validate(p, () => p);
  const pose = joints(p, "turn", 1);
  assert.deepEqual(pose.bones.get("neck")!.origin, [31, 21]);
  assert.deepEqual(pose.bones.get("braid")!.origin, [34, 21]);
  assert.equal(pose.bones.get("braid")!.angle, 0);
  assert.equal(pose.bones.get("neck")!.angle, 90);
  assert.equal(pose.bones.get("braid")!.angle, joints(p, "turn", 0).bones.get("neck")!.angle);
  assert.deepEqual(pose.limbs.get("hand")!.root, [28, 21]);
  assert.equal(r.frame(p, "turn", 1, "hair").get(34, 22), rgba(p.palette.D));
  assert.deepEqual(r.frame(p).data, pristine);
  assert.deepEqual(motion(r, p, "turn")!.limbs.hand.detached, []);
});

test("local FK, constrained IK, held angles and bone limits work in the same frame", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  p.bones!.chest.limit = [-15, 15];
  p.rig!.hand.swing = [-40, 40];
  p.rig!.hand.flex = [15, 90];
  p.rig!.foot.flex = [50, 150];
  animate(p, "limits", {
    durations: [80],
    keys: {
      bones: { chest: [[0, 0, 0, 45]] },
      fk: { hand: [[0, -65, 120, 14]] },
      ik: { foot: [[0, 21, 33]] },
    },
  });
  validate(p, () => p);
  const state = joints(p, "limits", 0),
    hand = state.limbs.get("hand")!;
  assert.equal(hand.angle, 14);
  assert.equal(hand.fk, true);
  assert.deepEqual(hand.end, forward(hand.root, [-40, 90], p.rig!.hand, 15).end);
  const analysis = motion(r, p, "limits")!;
  assert.deepEqual(analysis.boneLimits, { chest: [0] });
  assert.deepEqual(analysis.limbs.hand.limited, [0]);
  assert.deepEqual(analysis.limbs.foot.limited, [0]);
  assert.deepEqual(analysis.limbs.foot.unreachable, []);
  animate(p, "limits", { keys: { ik: { hand: [[0, 26, 24]] } } });
  assert.equal(p.animations.limits.keys!.fk?.hand, undefined);
  assert.ok(p.animations.limits.keys!.ik?.foot);
  assert.equal(p.animations.limits.keys!.bones!.chest.length, 1);
});

test("foot planting across frame zero compensates forward travel and reports an unreachable stance", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  animate(p, "step", {
    durations: [90, 90, 90, 90],
    ground: { y: 33, advanceX: 2 },
    keys: { ik: { foot: [[0, 21, 29]] }, locks: { foot: [{ start: 3, end: 1, x: 23 }] } },
  });
  validate(p, () => p);
  const report = motion(r, p, "step")!;
  assert.deepEqual(report.limbs.foot.contacts, [0, 1, 3]);
  assert.deepEqual(report.limbs.foot.slip, []);
  assert.deepEqual(report.limbs.foot.lockMiss, []);
  assert.deepEqual(
    [3, 0, 1].map((i) => joints(p, "step", i).limbs.get("foot")!.end[0]),
    [23, 21, 19],
  );
  animate(p, "step", { keys: { locks: { foot: [{ start: 0, end: 0, x: 42 }] } } });
  const broken = motion(r, p, "step")!;
  assert.deepEqual(broken.limbs.foot.lockMiss, [0]);
  assert.deepEqual(broken.limbs.foot.unreachable, [0]);
  assert.ok(!broken.suggestions?.some((s) => s.limb === "foot" && s.frame === 0));
});

test("invalid skeletons, conflicting tracks and overlapping locks are rejected", () => {
  const p = puppet(),
    check = () => validate(p, () => p);
  p.bones!.root.parent = "neck";
  assert.throws(check, /cycle/);
  delete p.bones!.root.parent;
  p.bones!.root.layers = ["head"];
  assert.throws(check, /driver/);
  delete p.bones!.root.layers;
  p.rig!.hand.flex = [90, 30];
  assert.throws(check, /angle range/);
  delete p.rig!.hand.flex;
  animate(p, "test", {
    durations: [80, 80],
    keys: {
      bones: {
        neck: [
          [1, 0, 0],
          [1, 0, 0],
        ],
      },
    },
  });
  assert.throws(check, /increase/);
  animate(p, "test", { durations: [80, 80], keys: {}, tracks: { head: [[0, 0]] } }, true);
  assert.throws(check, /bound layer/);
  animate(
    p,
    "test",
    {
      durations: [80, 80],
      keys: {
        locks: {
          foot: [
            { start: 1, end: 0, x: 21 },
            { start: 0, end: 0, x: 21 },
          ],
        },
      },
      ground: { y: 33 },
    },
    true,
  );
  assert.throws(check, /Overlapping/);
  animate(p, "test", { durations: [90], keys: { bones: { ghost: [[0, 0, 0]] } } }, true);
  assert.throws(check, /Unknown bones/);
});

test("FK and IK agree for both bend directions and rotated parents up to pixel rounding", () => {
  for (const bend of ["left", "right"] as const)
    for (let a = -120; a <= 120; a += 10)
      for (let b = 5; b <= 145; b += 10) {
        const chain = { bend, upper: 9, lower: 7 },
          fk = forward([20, 20], [a, b], chain, 15);
        const ik = solve([20, 20], fk.end, chain, 15);
        assert.ok(ik.miss < 1);
        assert.ok(Math.hypot(fk.end[0] - ik.end[0], fk.end[1] - ik.end[1]) <= 1);
      }
});
