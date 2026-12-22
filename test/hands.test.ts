import assert from "node:assert/strict";
import test from "node:test";
import { animate, newProject, projectSchema, validate, type Limb, type Project } from "../src/model.js";
import { joints, soleOffset } from "../src/limbs.js";
import { motion } from "../src/motion.js";
import { Renderer } from "../src/render.js";
import { rgba } from "../src/pixels.js";
import { capture, insertArticulation, insertPoses, transfer } from "../src/library.js";
import { posePlan } from "../src/poseplan.js";
import { transition } from "../src/transition.js";

function puppet() {
  const p = newProject({
    id: "hands",
    width: 48,
    height: 48,
    palette: { A: "101010", B: "404040", C: "a0a0a0", D: "eeeeee", M: "ef9741", Y: "ffec29", G: "164cc2" },
    layers: [
      { name: "body", ops: ["box B 20 20 9 9"] },
      { name: "staff", pivot: [6, 6], ops: ["line D 6 1 6 10"], onlyIn: ["grip"] },
      { name: "arm", ops: [] },
      { name: "leg", ops: [] },
    ],
  });
  const common: Limb = {
    kind: "arm",
    parent: "body",
    root: [24, 24],
    upper: 6,
    lower: 8,
    width: 5,
    bend: "right",
    colors: "ABCD",
  };
  p.rig = {
    arm: {
      ...common,
      taper: [5, 3, 1],
      hand: "swim",
      hands: {
        swim: { grid: ".M./MMM/MMM/.M./.Y.", pivot: [1, 0] },
        fist: { grid: "GGG/GGG/GGG", follow: "fixed" },
        hold: { grid: ".M./MMM/.G.", pivot: [1, 0], follow: "angle" },
      },
    },
    leg: { ...common, kind: "leg", taper: [5, 3, 3] },
  };
  return p;
}
const check = (p: Project) => validate(projectSchema.parse(p), () => p);
const pose = (p: Project, key: string, i: number, limb = "arm") => joints(p, key, i).limbs.get(limb)!;
const report = (p: Project, key: string) => motion(new Renderer(() => p), p, key)!.limbs;

test("A tapered arm and asymmetric hand follow the forearm around all four quadrants", () => {
  const p = puppet();
  animate(p, "turn", {
    durations: [80, 80, 80, 80],
    keys: {
      fk: {
        arm: [
          [0, 0, 0],
          [1, 90, 0],
          [2, 180, 0],
          [3, -90, 0],
        ],
      },
    },
  });
  check(p);
  const r = new Renderer(() => p);
  for (const [i, [x, y]] of [
    [24, 42],
    [6, 24],
    [24, 6],
    [42, 24],
  ].entries()) {
    const image = r.frame(p, "turn", i, "arm");
    assert.equal(image.get(x, y), rgba(p.palette.Y));
    assert.equal(image.get(...pose(p, "turn", i).end), rgba(p.palette.M));
  }
  const image = r.frame(p, "turn", 0, "arm");
  const count = (y: number) => image.data.slice(y * 48, (y + 1) * 48).filter(Boolean).length;
  assert.deepEqual([count(24), count(30), count(37)], [5, 3, 1]);
  assert.deepEqual(report(p, "turn").arm.detached, []);
});

test("Hand selection, held twists and resets work on the rest pose and survive round trips", () => {
  const p = puppet();
  p.animations.base.targets = { arm: [[24, 38]] };
  animate(p, "wave", {
    durations: [100, 100, 100, 100, 100],
    articulation: {
      arm: [
        { frame: 1, hand: "fist" },
        { frame: 2, angle: 30 },
        { frame: 4, hand: null, angle: 0 },
      ],
    },
  });
  check(p);
  assert.equal(pose(p, "wave", 0).hand?.name, "swim");
  assert.deepEqual(pose(p, "wave", 3).hand, { name: "fist", angle: 30 });
  assert.equal(pose(p, "wave", 4).hand?.name, "swim");
  const r = new Renderer(() => p);
  assert.equal(r.frame(p, "wave", 1).get(24, 38), rgba(p.palette.G));
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(new Renderer(() => saved).frame(saved, "wave", 3).data, r.frame(p, "wave", 3).data);
  animate(p, "wave", { articulation: { arm: [] } });
  assert.equal(p.animations.wave.articulation, undefined);
  assert.deepEqual(new Renderer(() => p).frame(p, "wave", 3).data, r.frame(p, "base", 0).data);
});

test("Fractional projected lengths alter the actual IK and FK solution and reach report", () => {
  const p = puppet();
  animate(p, "push", {
    durations: [90, 90, 90],
    keys: { fk: { arm: [[0, 0, 0]] } },
    articulation: {
      arm: [
        { frame: 0, upper: 0.5, lower: 0.625 },
        { frame: 2, lower: 0.4 },
      ],
    },
  });
  assert.deepEqual(pose(p, "push", 1).joint, [24, 27]);
  assert.deepEqual(pose(p, "push", 1).end, [24, 32]);
  assert.equal(pose(p, "push", 2).projection?.lower, 3.2);
  animate(p, "push", { keys: { ik: { arm: [[0, 24, 32]] } } });
  check(p);
  assert.deepEqual(pose(p, "push", 0).joint, [24, 27]);
  assert.deepEqual(pose(p, "push", 0).end, [24, 32]);
  assert.deepEqual(report(p, "push").arm.unreachable, [2]);
  assert.deepEqual([p.rig!.arm.upper, p.rig!.arm.lower], [6, 8]);
});

test("A visible grip restores the required reach and follows the prop angle, impossible targets still warn", () => {
  const p = puppet();
  p.rig!.arm.held = "staff";
  p.rig!.arm.softness = 3;
  animate(p, "grip", {
    durations: [90, 90],
    targets: {
      arm: [
        [24, 36, 90],
        [24, 42, 90],
      ],
    },
    articulation: { arm: [{ frame: 0, hand: "hold", upper: 0.5, lower: 0.5 }] },
  });
  check(p);
  const first = pose(p, "grip", 0);
  assert.deepEqual(first.end, [24, 36]);
  assert.equal(first.projection!.upper + first.projection!.lower, 12);
  assert.equal(new Renderer(() => p).frame(p, "grip", 0).get(22, 36), rgba(p.palette.G));
  const result = report(p, "grip").arm;
  assert.deepEqual(result.projectionAdjusted, [0, 1]);
  assert.deepEqual(result.grip, []);
  assert.deepEqual(result.unreachable, [1]);
});

test("Planted legs use tapered ankle thickness and keep locks even with projection", () => {
  const p = puppet();
  const leg = p.rig!.leg;
  assert.equal(soleOffset(leg), 1);
  animate(p, "plant", {
    durations: [100, 100, 100],
    ground: { y: 39 },
    keys: {
      ik: {
        leg: [
          [0, 24, 38],
          [1, 24, 38],
          [2, 24, 32],
        ],
      },
      locks: { leg: [{ start: 0, end: 0, x: 24 }] },
    },
    articulation: { leg: [{ frame: 0, upper: 0.5, lower: 0.5 }] },
  });
  check(p);
  const result = report(p, "plant").leg;
  assert.deepEqual(result.contacts, [0, 1]);
  assert.deepEqual(result.lockMiss, []);
  assert.deepEqual(result.projectionAdjusted, [0, 1]);
  const anchored = joints(p, "plant", 2, new Map([["leg", [24, 38]]])).limbs.get("leg")!;
  assert.deepEqual(anchored.end, [24, 38]);
  assert.equal(anchored.projection?.adjusted, true);
});

test("The rotated hand, including erased pixels and same-color overlays, drives diagnostics", () => {
  const p = puppet();
  animate(p, "hide", {
    durations: [90, 90, 90],
    targets: { arm: [[38, 24]] },
    cels: { "1": ["box M 38 22 5 5"] },
    layerCels: { arm: { "2": ["box - 38 22 5 5"] } },
  });
  check(p);
  const result = report(p, "hide").arm;
  assert.deepEqual(result.occluded, [1, 2]);
  assert.deepEqual(result.detached, [2]);
});

test("Invalid poses, dimensions, references, timing and scales are rejected", () => {
  const p = puppet();
  for (const input of [
    { grid: "M/.." },
    { grid: "M", pivot: [0, 1] as [number, number] },
    { grid: "." },
    { grid: "Z" },
  ]) {
    const bad = structuredClone(p);
    bad.rig!.arm.hands!.swim = input;
    assert.throws(() => check(bad), /hand/i);
  }
  for (const track of [
    [{ frame: 0, hand: "unknown" }],
    [{ frame: 0, upper: 0 }],
    [{ frame: 0, lower: 1.5 }],
    [
      { frame: 0, angle: 0 },
      { frame: 0, angle: 1 },
    ],
    [{ frame: 1, upper: 1 }],
    [{ frame: 0 }],
  ]) {
    const bad = structuredClone(p);
    animate(bad, "bad", { durations: [100], targets: { arm: [[24, 38]] }, articulation: { arm: track } });
    assert.throws(() => check(bad));
  }
});

function library() {
  const p = puppet();
  animate(p, "source", {
    durations: [80, 80, 80],
    keys: { fk: { arm: [[0, 0, 0]] } },
    articulation: {
      arm: [
        { frame: 0, hand: "fist", angle: 170, lower: 0.5 },
        { frame: 1, hand: "swim", angle: -170, lower: 1 },
        { frame: 2, hand: "hold", angle: 0, lower: 0.25 },
      ],
    },
  });
  capture(p, "source", 0, "close");
  capture(p, "source", 1, "extend");
  capture(p, "source", 2, "center");
  return p;
}

test("Saved poses insert the wrist drawing, twist and reach by value, with explicit overrides", () => {
  const p = library();
  const marks = [
    { frame: 0, pose: "close" },
    { frame: 2, pose: "extend" },
  ];
  animate(p, "copy", {
    durations: [80, 80, 80],
    keys: insertPoses(p, "copy", marks),
    articulation: insertArticulation(p, "copy", marks),
  });
  capture(p, "source", 2, "close", true);
  check(p);
  const r = new Renderer(() => p);
  assert.deepEqual(r.frame(p, "copy", 1).data, r.frame(p, "source", 0).data);
  assert.deepEqual(r.frame(p, "copy", 2).data, r.frame(p, "source", 1).data);
  assert.deepEqual(insertArticulation(p, "copy", marks, { arm: [] }), { arm: [] });
});

test("Pose plans hold drawings, tween projected lengths in actual time, and re-block a changed breakdown", () => {
  const p = library();
  posePlan(p, "plan", {
    stage: "block",
    main: [
      { frame: 1, pose: "close" },
      { frame: 3, pose: "extend" },
    ],
    durations: [40, 30, 90, 60, 60],
  });
  assert.equal(pose(p, "plan", 0).hand?.name, "swim");
  assert.deepEqual(pose(p, "plan", 2).end, [24, 34]);
  posePlan(p, "plan", { stage: "tween" });
  const mid = pose(p, "plan", 2);
  assert.equal(mid.hand?.name, "fist");
  assert.equal(mid.hand?.angle, 175);
  assert.deepEqual(mid.end, [24, 35]);
  posePlan(p, "plan", { stage: "breakdown", breakdowns: [{ frame: 2, pose: "center" }] });
  assert.equal(pose(p, "plan", 2).hand?.name, "hold");
  assert.deepEqual(pose(p, "plan", 2).end, [24, 32]);
  posePlan(p, "plan", { stage: "tween", interpolation: "smooth" });
  capture(p, "source", 1, "center", true);
  check(p);
  assert.equal(pose(p, "plan", 2).hand?.name, "hold");
  const other = puppet();
  transfer(p, other, { sourceAnimation: "plan", animation: "mirror" });
  check(other);
  const r = new Renderer(() => p),
    dst = new Renderer(() => other);
  for (let i = 0; i < 5; i++)
    assert.deepEqual(r.frame(p, "plan", i).data, dst.frame(other, "mirror", i).data);
});

test("A transition preserves both cuts, chooses a drawing and blends length and twist over the shorter arc", () => {
  const p = library();
  const info = transition(p, "join", {
    from: "source",
    fromFrame: 0,
    to: "source",
    toFrame: 1,
    frames: 3,
    ms: 80,
    easing: "linear",
    loop: false,
  });
  check(p);
  const r = new Renderer(() => p);
  assert.deepEqual(r.frame(p, "join", 0).data, r.frame(p, "source", 0).data);
  assert.deepEqual(r.frame(p, "join", info.secondClip).data, r.frame(p, "source", 1).data);
  assert.deepEqual(r.frame(p, "join", info.secondClip + 1).data, r.frame(p, "source", 2).data);
  assert.equal(pose(p, "join", 1).hand?.name, "fist");
  assert.equal(pose(p, "join", 3).hand?.name, "swim");
  assert.equal(Math.abs(pose(p, "join", 2).hand!.angle), 180);
  assert.equal(pose(p, "join", 2).projection?.lower, 6);
});

test("Retargeting maps hand tracks, rescales IK by projected reach and checks named drawings", () => {
  const p = puppet(),
    dst = puppet();
  animate(p, "try", {
    durations: [70],
    keys: { ik: { arm: [[0, 24, 34]] } },
    articulation: { arm: [{ frame: 0, hand: "fist", lower: 0.5 }] },
  });
  const arm = dst.rig!.arm;
  arm.upper = 8;
  arm.lower = 6;
  dst.layers.find((layer) => layer.name === "arm")!.name = "other";
  dst.rig!.other = arm;
  delete dst.rig!.arm;
  const opts = { sourceAnimation: "try", animation: "copy", limbMap: { arm: "other" } };
  transfer(p, dst, opts);
  check(dst);
  const copied = pose(dst, "copy", 0, "other");
  assert.equal(copied.hand?.name, "fist");
  assert.deepEqual(copied.end, [24, 35]);
  assert.notEqual(p.animations.try.articulation!.arm, dst.animations.copy.articulation!.other);
  delete arm.hands!.fist;
  assert.throws(() => transfer(p, dst, { ...opts, animation: "other" }), /Missing hand drawing/);
});
