import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, projectSchema, validate, type Project, type Keys } from "../src/model.js";
import { joints } from "../src/limbs.js";
import { motion } from "../src/motion.js";
import { Renderer } from "../src/render.js";
import { rgba } from "../src/pixels.js";
import { depthSample } from "../src/bones.js";
import { inspectClip, Reviews } from "../src/review.js";

function puppet() {
  const p = newProject({
    id: "depth",
    width: 40,
    height: 40,
    palette: { A: "101010", B: "403020", C: "55AACC", D: "FFFF99", E: "FF4488", F: "345678" },
    layers: [
      { name: "wall", ops: ["box F 0 0 40 40"] },
      { name: "arm", ops: [] },
      { name: "cup", ops: ["line D 24 20 24 25"], pivot: [24, 20], onlyIn: ["carry"] },
      { name: "coat", ops: ["box E 7 15 23 14"] },
      { name: "border", ops: ["dot B 21 20"] },
    ],
  });
  p.rig = {
    arm: {
      kind: "arm",
      parent: "coat",
      root: [8, 20],
      upper: 10,
      lower: 10,
      bend: "left",
      width: 3,
      colors: "ABCD",
      tip: "D",
    },
  };
  p.animations.base.targets = { arm: [[28, 20]] };
  animate(p, "reach", { durations: [40, 120, 40, 120], keys: { fk: { arm: [[0, -90, 0]] } } });
  return p;
}
const verify = (p: Project) => validate(projectSchema.parse(p), () => p);
const arm = (p: Project, frame = 0, key = "reach") => joints(p, key, frame).limbs.get("arm")!;
const close = (v: number, expected: number, precision = 1e-6) =>
  assert.ok(Math.abs(v - expected) < precision, v + " vs " + expected);

test("Z keys interpolate by time including the seam without wrapping the last coordinate as a rotation", () => {
  const p = puppet(),
    a = p.animations.reach;
  const path = [
    [0, 0, 20, -170],
    [2, 4, 0, 190],
  ];
  assert.deepEqual(depthSample(a, 1, path), [1, 15, -80]);
  assert.deepEqual(depthSample(a, 3, path), [3, 5, 100]);
  a.keys!.interpolation = "step";
  assert.deepEqual(depthSample(a, 3, path), [4, 0, 190]);
  a.keys!.interpolation = "smooth";
  close(depthSample(a, 1, path)![0], 0.625);
  animate(p, "reach", {
    keys: {
      depth: {
        arm: [
          [0, 0, 0, 0],
          [2, 0, 6, 6],
        ],
      },
    },
  });
  verify(p);
  animate(p, "reach", { keys: { depth: { arm: [] } } });
  assert.equal(arm(p).depth, undefined);
  assert.ok(p.animations.reach.keys!.fk!.arm);
});

test("Orthographic projection shortens both segments, per-pixel Z crosses the torso and preserves exterior layers", () => {
  const p = puppet(),
    r = new Renderer(() => p),
    reviews = new Reviews();
  const initial = inspectClip(r, p, "reach");
  reviews.record(initial);
  assert.equal(arm(p).depth, undefined);
  assert.deepEqual(arm(p).end, [28, 20]);
  animate(p, "reach", {
    keys: {
      depth: {
        arm: [
          [0, -6, 0, 6],
          [2, 6, 0, -6],
        ],
      },
    },
  });
  verify(p);
  const pose = arm(p);
  assert.deepEqual(pose.joint, [16, 20]);
  assert.deepEqual(pose.end, [24, 20]);
  close(pose.projection!.upper, 8);
  close(pose.projection!.lower, 8);
  close(pose.depth!.flex, 0, 1e-5);
  const before = r.layerIds(p, "reach", 0),
    after = r.layerIds(p, "reach", 2);
  assert.equal(before[20 * 40 + 12], 4);
  assert.equal(before[20 * 40 + 16], 4);
  assert.equal(before[20 * 40 + 19], 2);
  assert.equal(before[20 * 40 + 21], 5);
  assert.equal(after[20 * 40 + 12], 2);
  assert.equal(after[20 * 40 + 19], 4);
  assert.equal(r.frame(p, "reach", 0).get(24, 20), rgba(p.palette.D));
  assert.ok(r.frame(p, "reach", 0, "arm").get(12, 20));
  assert.ok(reviews.missing(inspectClip(r, p, "reach")).includes("preview"));
  p.layers[3].ops = ["box E 14 15 16 14"];
  assert.equal(new Renderer(() => p).layerIds(p, "reach", 0)[20 * 40 + 12], 2);
});

test("Spatial flex and signed pitch limits constrain real segments including exact camera-axis projections", () => {
  const p = puppet(),
    def = p.rig!.arm;
  def.z = [0, 10, 10];
  def.depthLimits = { upper: [-30, 30], lower: [-20, 20], flex: [0, 60] };
  animate(p, "reach", { keys: { fk: { arm: [[0, 0, 100]] } } });
  verify(p);
  const pose = arm(p);
  close(pose.depth!.tilt[0], 30);
  close(pose.depth!.flex, 60);
  assert.ok(pose.limited && pose.depth!.clamped);
  assert.deepEqual(motion(new Renderer(() => p), p, "reach")!.limbs.arm.depthClamped, [0, 1, 2, 3]);
  def.depthLimits = { flex: [0, 25] };
  def.z = [0, 8, 0];
  animate(p, "reach", { keys: { fk: { arm: [[0, 0, 0]] } } });
  const adjusted = arm(p);
  assert.ok(adjusted.depth!.adjusted);
  close(adjusted.depth!.flex, 25, 0.001);
  def.depthLimits = { upper: [75, 85], lower: [-85, -75], flex: [0, 30] };
  assert.ok(arm(p).depth!.conflict);
  assert.deepEqual(motion(new Renderer(() => p), p, "reach")!.limbs.arm.depthConflict, [0, 1, 2, 3]);
  def.depthLimits = { flex: [0, 130] };
  def.z = [0, 10, 10];
  animate(p, "reach", { keys: { ik: { arm: [[0, 18, 20]] } } });
  const axial = arm(p);
  assert.deepEqual(axial.root, axial.joint);
  assert.deepEqual(axial.end, [18, 20]);
  close(axial.depth!.flex, 90);
  assert.ok(!axial.miss && !axial.limited);
  def.z = [0, 10, 20];
  animate(p, "reach", { targets: { arm: [[8, 20]] } });
  assert.deepEqual(arm(p).end, [8, 20]);
  close(arm(p).depth!.flex, 0);
});

test("Grip follows wrist depth and planted feet relax projection rather than lose contact", () => {
  const p = puppet(),
    def = p.rig!.arm;
  def.held = "cup";
  animate(p, "carry", {
    durations: [80, 80],
    keys: {
      ik: {
        arm: [
          [0, 24, 20],
          [1, 28, 20],
        ],
      },
      depth: {
        arm: [
          [0, -4, 2, 8],
          [1, 0, 8, 16],
        ],
      },
    },
  });
  verify(p);
  const r = new Renderer(() => p);
  assert.equal(r.layerIds(p, "carry", 0)[23 * 40 + 24], 3);
  assert.deepEqual(arm(p, 1, "carry").end, [28, 20]);
  assert.ok(arm(p, 1, "carry").depth!.adjusted);
  assert.deepEqual(motion(r, p, "carry")!.limbs.arm.grip, []);
  assert.deepEqual(motion(r, p, "carry")!.limbs.arm.projectionAdjusted, [1]);
  delete def.held;
  def.kind = "leg";
  def.root = [18, 10];
  def.tip = "D";
  animate(p, "step", {
    durations: [60],
    ground: { y: 31 },
    keys: {
      ik: { arm: [[0, 18, 30]] },
      depth: { arm: [[0, -2, -10, -15]] },
      locks: { arm: [{ start: 0, end: 0, x: 18 }] },
    },
  });
  verify(p);
  assert.deepEqual(arm(p, 0, "step").end, [18, 30]);
  assert.deepEqual(motion(new Renderer(() => p), p, "step")!.limbs.arm.lockMiss, []);
});

test("Bone depths inherit, add to keyed offsets and drive sockets during body rotation", () => {
  const p = puppet();
  p.bones = {
    base: { pivot: [8, 20], z: 2 },
    spine: { parent: "base", layers: ["coat"], pivot: [8, 20], z: -3 },
  };
  p.rig!.arm.socket = "spine";
  animate(p, "reach", {
    keys: {
      bones: { base: [[0, 0, 0, 90]] },
      boneZ: {
        base: [
          [0, 2],
          [2, 6],
        ],
      },
      depth: { arm: [[0, 1, 7, 13]] },
    },
  });
  verify(p);
  const state = joints(p, "reach", 1);
  close(state.layers.get("coat")!.z!, 2);
  assert.deepEqual(arm(p, 1).depth!.z, [3, 9, 15]);
  assert.deepEqual(arm(p, 1).end, [8, 36]);
  assert.deepEqual(arm(p, 0, "base").end, [28, 20]);
});

test("Invalid depths, bad limits, unknown drivers and ambiguous frames are rejected", () => {
  const invalid: Keys[] = [
    { depth: { arm: [[0, 1, 1]] } },
    {
      depth: {
        arm: [
          [0, 1, 1, 1],
          [0, 2, 2, 2],
        ],
      },
    },
    { depth: { arm: [[4, 0, 0, 1]] } },
    { depth: { arm: [[0.5, 1, 2, 3]] } },
    { depth: { coat: [[0, 1, 1, 1]] } },
    { boneZ: { missing: [[0, 1]] } },
  ];
  for (const bad of invalid) {
    const p = puppet();
    animate(p, "reach", { keys: bad });
    assert.throws(() => verify(p));
  }
  const p = puppet();
  p.rig!.arm.depthLimits = { lower: [0, 91] };
  assert.throws(() => verify(p), /angle range/);
  p.rig!.arm.depthLimits = { flex: [130, 10] };
  assert.throws(() => verify(p), /angle range/);
});
