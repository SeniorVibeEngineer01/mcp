import assert from "node:assert/strict";
import test from "node:test";
import { animate, newProject, validate, type Limb } from "../src/model.js";
import { joints, solve } from "../src/limbs.js";
import { motion, skeleton } from "../src/motion.js";
import { Renderer } from "../src/render.js";
import { rgba } from "../src/pixels.js";

const leg: Limb = {
  kind: "leg",
  parent: "body",
  root: [12, 10],
  upper: 6,
  lower: 6,
  bend: "right",
  width: 3,
  colors: "ABCD",
  tip: "AAB../ABCCC/AAAAA",
};
function sprite() {
  const p = newProject({
    id: "rigtest",
    width: 32,
    height: 32,
    palette: { A: "171022", B: "403542", C: "ffc04f", D: "fff8ce" },
    layers: [
      { name: "leg", ops: ["dot B 2 4"] },
      { name: "body", pivot: [12, 10], ops: ["box B 9 3 7 9"] },
      { name: "pole", pivot: [20, 8], ops: ["line D 20 4 20 12"] },
      { name: "arm", ops: [] },
    ],
  });
  p.rig = {
    leg: structuredClone(leg),
    arm: { ...leg, kind: "arm", root: [12, 5], bend: "left", held: "pole", tip: "CCC/CDC/CCC" },
  };
  return p;
}

test("two-bone solver keeps the bend side and segment lengths over 21,624 pose requests", () => {
  let count = 0;
  for (const [upper, lower] of [
    [2, 2],
    [5, 7],
    [9, 4],
    [12, 12],
  ])
    for (const bend of ["right", "left"] as const) {
      for (let x = -25; x <= 25; x++)
        for (let y = -26; y <= 26; y++) {
          const pose = solve([0, 0], [x, y], { upper, lower, bend });
          count++;
          const [u, v] = pose.joint,
            [ex, ey] = pose.end;
          assert.ok(Math.abs(Math.hypot(u, v) - upper) <= Math.SQRT1_2 + 1e-8);
          assert.ok(Math.abs(Math.hypot(u - ex, v - ey) - lower) <= Math.SQRT2 + 1e-8);
          const d = Math.hypot(x, y);
          assert.ok(Math.abs(pose.miss - Math.max(0, d - upper - lower, Math.abs(upper - lower) - d)) < 1e-8);
          if (!pose.miss) {
            assert.deepEqual(pose.end, [x, y]);
            const signed = (u * y - v * x) * (bend === "right" ? 1 : -1);
            assert.ok(signed >= -Math.SQRT1_2 * d - 1e-8);
          }
        }
    }
  assert.equal(count, 21624);
});

test("root follows body rotation, attached prop follows wrist instead of orbiting its original pivot", () => {
  const p = sprite();
  animate(p, "reach", {
    durations: [100, 100],
    tracks: {
      body: [
        [1, 2, 90],
        [0, 0],
      ],
    },
    targets: {
      arm: [
        [21, 11, 90],
        [18, 10, 0],
      ],
    },
  });
  const r = new Renderer(() => p);
  assert.deepEqual(joints(p, "reach", 0).limbs.get("arm")!.root, [18, 12]);
  const pole = r.frame(p, "reach", 0, "pole");
  assert.equal(pole.get(17, 11), rgba(p.palette.D));
  assert.equal(pole.get(25, 11), rgba(p.palette.D));
  assert.equal(pole.get(20, 8), 0);
  assert.equal(r.frame(p, "reach", 1, "pole").get(18, 6), rgba(p.palette.D));
  const result = motion(r, p, "reach")!;
  assert.deepEqual(result.limbs.arm.grip, []);
  assert.deepEqual(result.limbs.arm.detached, []);
  assert.equal(r.frame(p).get(2, 4), rgba(p.palette.B));
  assert.equal(motion(r, p, "base"), undefined);
});

test("a held prop can be limited to one clip without altering previous poses or raising false grip errors", () => {
  const p = sprite();
  for (const key of ["walk", "lift"]) animate(p, key, { durations: [90], targets: { arm: [[19, 8]] } });
  const r = new Renderer(() => p);
  const prop = p.layers.find((l) => l.name === "pole")!;
  prop.onlyIn = ["lift"];
  assert.deepEqual(motion(r, p, "walk")!.limbs.arm.grip, []);
  assert.ok(!r.frame(p, "walk", 0, "pole").data.some(Boolean));
  assert.ok(r.frame(p, "lift", 0, "pole").data.some(Boolean));
  const walk = r.frame(p, "walk");
  prop.onlyIn = [];
  assert.notDeepEqual(r.frame(p, "walk").data, walk.data);
  p.layers.splice(p.layers.indexOf(prop), 1);
  delete p.rig!.arm.held;
  assert.deepEqual(r.frame(p, "walk").data, walk.data);
});

test("stance checks wrap across the loop, account for forward speed and report penetration", () => {
  const p = sprite();
  animate(p, "step", {
    durations: [100, 100, 100, 100],
    ground: { y: 21, advanceX: 2 },
    targets: {
      leg: [
        [12, 20],
        [10, 20],
        [12, 16],
        [14, 20],
      ],
    },
  });
  const verify = () => motion(new Renderer(() => p), p, "step")!;
  const first = verify();
  assert.deepEqual(first.limbs.leg.contacts, [0, 1, 3]);
  assert.deepEqual(first.limbs.leg.slip, []);
  assert.deepEqual(first.airborne, [2]);
  animate(p, "step", {
    targets: {
      leg: [
        [12, 20],
        [10, 20],
        [12, 21],
        [15, 20],
      ],
    },
  });
  assert.deepEqual(verify().limbs.leg.slip, [0]);
  assert.deepEqual(verify().limbs.leg.below, [2]);
});

test("motion catches a broken painted limb, missing torso, lost grip, impossible reach and hidden parents", () => {
  const p = sprite();
  animate(p, "errors", {
    durations: [80, 80, 80, 80, 80],
    tracks: { body: [[0, 0], [0, 0], [0, 0], [0, 0], false] },
    targets: {
      arm: [
        [21, 5],
        [21, 5],
        [21, 5],
        [30, 5],
        [16, 5],
      ],
    },
    layerCels: {
      arm: { "0": ["box - 16 0 2 31"] },
      body: { "1": ["box - 0 0 32 32"] },
      pole: { "2": ["box - 0 0 32 32"] },
    },
  });
  const r = new Renderer(() => p);
  const result = motion(r, p, "errors")!.limbs.arm;
  assert.deepEqual(result.detached, [0, 1]);
  assert.deepEqual(result.grip, [2]);
  assert.deepEqual(result.unreachable, [3]);
  assert.deepEqual(result.hidden, [4]);
  assert.ok(!r.frame(p, "errors", 4, "pole").data.some(Boolean));
  assert.ok(!r.frame(p, "errors", 4, "arm").data.some(Boolean));
  const im = r.frame(p, "errors", 3);
  const original = im.data.slice();
  assert.equal(skeleton(im, p, "errors", 3).get(24, 5), rgba("ff3030"));
  assert.deepEqual(r.frame(p, "errors", 3).data, original);
});

test("abrupt rotation detects a reversing shin at the loop, ignores root translation and hidden joints", () => {
  const p = sprite();
  animate(p, "sprint", {
    durations: [70, 70, 70, 70, 70, 70],
    tracks: { body: [[0, 0], [6, 0], false, [0, 0], [0, 0], [0, 0]] },
    targets: {
      leg: [
        [12, 22],
        [18, 22],
        [24, 10],
        [12, 0],
        [13, 10],
        [12, 0],
      ],
    },
  });
  const report = motion(new Renderer(() => p), p, "sprint")!.limbs.leg;
  assert.ok(report.abrupt.includes(0));
  assert.ok(!report.abrupt.some((i) => [1, 2, 3].includes(i)));
  assert.deepEqual(report.folded, [4]);
  // With the full limb outstretched the knee is collinear on both sides.
  animate(
    p,
    "sprint",
    {
      durations: [80, 80],
      targets: {
        leg: [
          [12, 22],
          [24, 10],
        ],
      },
    },
    true,
  );
  assert.deepEqual(motion(new Renderer(() => p), p, "sprint")!.limbs.leg.abrupt, []);
});

test("overdraw with identical colors and final overlays can hide a glove without detaching it", () => {
  const p = sprite();
  p.layers.push({ name: "cover", ops: ["grid 18 5 CCC/CDC/CCC"] });
  animate(p, "overlap", {
    durations: [80, 80, 80],
    targets: { arm: [[19, 6]] },
    tracks: { cover: [[0, 0], false, false] },
    cels: { "2": ["grid 18 5 CCC/CDC/CCC"] },
  });
  const r = new Renderer(() => p);
  assert.deepEqual(r.frame(p, "overlap", 0).data, r.frame(p, "overlap", 1).data);
  const arm = motion(r, p, "overlap")!.limbs.arm;
  assert.deepEqual(arm.occluded, [0, 2]);
  assert.deepEqual(arm.detached, []);
});

test("a loose pixel below a raised foot cannot create a false contact", () => {
  const p = sprite();
  animate(p, "step", {
    durations: [80, 80],
    ground: { y: 21 },
    targets: {
      leg: [
        [12, 16],
        [12, 20],
      ],
    },
    layerCels: { leg: { "0": ["dot A 1 21 12 21"] } },
  });
  const result = motion(new Renderer(() => p), p, "step")!;
  assert.deepEqual(result.airborne, [0]);
  assert.deepEqual(result.limbs.leg.contacts, [1]);
});

test("target suggestions fix reach, reversal and folding without changing the source or grip angle", () => {
  const p = sprite();
  p.rig!.arm.root = [12, 10];
  const r = new Renderer(() => p);
  for (const path of [
    [
      [17, 8],
      [13, 13, 35],
      [9, 16],
      [11, 18],
      [15, 17],
      [19, 12],
    ],
    [
      [15, 20],
      [27, 10, 20],
      [19, 18],
    ],
    [
      [15, 19],
      [12, 10],
      [14, 20],
    ],
  ]) {
    animate(p, "swing", { durations: path.map(() => 80), targets: { arm: path } });
    const snapshot = structuredClone(p);
    const hint = motion(r, p, "swing")!.suggestions!;
    assert.deepEqual(p, snapshot);
    assert.equal(hint.length, 1);
    const { limb, frame, target } = hint[0];
    assert.equal(limb, "arm");
    assert.equal(frame, 1);
    assert.equal(target[2], path[1][2]);
    animate(p, "swing", { targets: { arm: path.map((v, i) => (i === frame ? target : v)) } });
    const result = motion(r, p, "swing")!;
    for (const field of ["unreachable", "abrupt", "folded", "grip"] as const)
      assert.deepEqual(result.limbs.arm[field], []);
    assert.equal(result.suggestions, undefined);
  }
});

test("suggestions leave feet locked on the ground even when the requested stance is unreachable", () => {
  const p = sprite();
  animate(p, "stand", { durations: [100], ground: { y: 23 }, targets: { leg: [[12, 27]] } });
  const result = motion(new Renderer(() => p), p, "stand")!;
  assert.deepEqual(result.limbs.leg.unreachable, [0]);
  assert.deepEqual(result.limbs.leg.contacts, [0]);
  assert.equal(result.suggestions, undefined);
});

test("lighting and frame edits do not create holes at extreme bends or mirrored poses", () => {
  for (const bend of ["right", "left"] as const)
    for (const width of [2, 3, 4, 5, 6]) {
      const p = sprite();
      p.rig!.leg = { ...leg, root: [12, 10], upper: 4, lower: 4, bend, width };
      const targets = Array.from({ length: 72 }, (_, i) => [
        12 + Math.round(7 * Math.cos((i * Math.PI) / 36)),
        10 + Math.round(7 * Math.sin((i * Math.PI) / 36)),
      ]);
      animate(p, "rotate", { durations: targets.map(() => 80), targets: { leg: targets } });
      const stats = motion(new Renderer(() => p), p, "rotate")!;
      assert.deepEqual(stats.limbs.leg.detached, []);
      assert.deepEqual(stats.limbs.leg.unreachable, []);
    }
});

test("inconsistent rigs fail validation and replacing a clip removes transient constraints", () => {
  const p = sprite();
  const validateNow = () => validate(p, () => p);
  animate(p, "broken", { durations: [90], targets: { arm: [[15, 8]] }, tracks: { pole: [[1, 1]] } });
  assert.throws(validateNow, /replace motion/);
  animate(p, "broken", { durations: [90], targets: { foot: [[0, 0]] } }, true);
  assert.throws(validateNow, /Define the limb/);
  animate(p, "broken", { durations: [90] }, true);
  assert.equal(p.animations.broken.targets, undefined);
  validateNow();
  p.rig!.leg.held = "pole";
  assert.throws(validateNow, /one owner/);
  delete p.rig!.leg.held;
  p.rig!.arm.parent = "leg";
  assert.throws(validateNow, /independent/);
  p.rig!.arm.parent = "body";
  p.rig!.leg.colors = "AXYZ";
  assert.throws(validateNow, /Unknown limb color/);
});
