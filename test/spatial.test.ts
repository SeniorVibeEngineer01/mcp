import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, validate, projectSchema, type Project, type Keys } from "../src/model.js";
import { joints } from "../src/limbs.js";
import { axes, rotate, length, sub, type Vec } from "../src/space.js";
import { contacts, pair, points, type BodyState } from "../src/collision.js";
import { motion } from "../src/motion.js";
import { sceneAnalysis } from "../src/scene.js";
import { capture, transfer } from "../src/library.js";
import { posePlan } from "../src/poseplan.js";
import { transition } from "../src/transition.js";
import { Renderer } from "../src/render.js";

function puppet() {
  const p = newProject({
    id: "test",
    width: 48,
    height: 48,
    palette: { A: "121212", B: "2585aa", C: "55ffce", D: "ffffff", E: "bb4433" },
    layers: [
      { name: "body", ops: ["box E 16 11 17 22"] },
      { name: "arm", ops: [] },
      { name: "leg", ops: [] },
    ],
  });
  p.bones = { hips: { pivot: [24, 30] }, chest: { pivot: [24, 16], parent: "hips", layers: ["body"] } };
  p.rig = {
    arm: {
      kind: "arm",
      root: [18, 16],
      upper: 8,
      lower: 8,
      width: 2,
      colors: "ABCD",
      parent: "body",
      socket: "chest",
      bend: "right",
      pole: [0, 1, 0],
      tip: "DDD/DDD/DDD",
    },
  };
  animate(p, "hit", { durations: Array(8).fill(60), keys: { ik3: { arm: [[0, 30, 16, 6]] } } });
  return p;
}
const state = (p: Project, i = 0) => joints(p, "hit", i);
const arm = (p: Project, i = 0) => state(p, i).limbs.get("arm")!;
const verify = (p: Project) => validate(projectSchema.parse(p), () => p);
const close = (v: number, expected: number, tolerance = 1e-5) =>
  assert.ok(Math.abs(v - expected) < tolerance, v + " vs " + expected);

test("3D targets preserve continuous bone lengths, elbow pole and exact reaches across singularities", () => {
  const p = puppet();
  verify(p);
  const pose = arm(p);
  assert.ok(pose.joint[1] > pose.root[1]);
  assert.deepEqual(pose.end, [30, 16]);
  close(pose.depth!.z[2], 6);
  for (const target of [
    [18, 16, 0],
    [18, 16, 16],
    [18, 16, -14],
    [17, 17, 0],
    [3, 15, -3],
    [18, 32, 0],
    [19, 12, 30],
  ]) {
    animate(p, "hit", { keys: { ik3: { arm: [[0, ...target]] } } });
    const q = arm(p),
      [a, b, c] = points(q);
    close(length(sub(b, a)), 8);
    close(length(sub(c, b)), 8);
    close(length(sub(c, target as Vec)), q.miss);
  }
});

test("Shoulder and hip turn in local axes, passing pitch and yaw to attachments and body volumes", () => {
  const p = puppet();
  p.rig!.leg = { ...p.rig!.arm, kind: "leg", socket: "hips", root: [30, 30] };
  p.volumes = { spine: { bone: "chest", a: [18, 16, 0], b: [30, 16, 0], radius: 2 } };
  animate(p, "hit", {
    keys: { ik3: { leg: [[0, 24, 40, 4]] }, turn: { hips: [[0, 30]], chest: [[0, 30, 0]] } },
  });
  verify(p);
  const s = state(p);
  close(s.limbs.get("leg")!.depth!.z[0], 3);
  close(arm(p).depth!.z[0], -6 * Math.sin(Math.PI / 3));
  assert.deepEqual(arm(p).root, [21, 16]);
  close(s.volumes[0].a[0], 21);
  close(s.volumes[0].b[0], 27);
  close(s.volumes[0].b[2], 6 * Math.sin(Math.PI / 3));
  const at = rotate(axes(0, 0, 90), [0, 2, 0]);
  close(at[1], 0);
  close(at[2], 2);
  animate(p, "hit", { keys: { turn: { chest: [], hips: [[0, 0, 30]] } } });
  close(state(p).bones.get("chest")!.z!, -7);
});

test("A fast forearm crosses a thin pin even when contact falls between sample times", () => {
  const p = puppet();
  p.rig!.arm.collisionRadius = 0.25;
  const state = (x: number, pin: number, from: number, to: number): BodyState => ({
    limbs: new Map([["arm", { root: [x, 4], joint: [x, 12], end: [x, 20], angle: 0, miss: 0 }]]),
    volumes: [{ name: "pin", a: [pin, 16, from], b: [pin, 16, to], radius: 0.1 }],
  });
  // The axis at y=16 must cross x=26.5 during a slide from 10 to 42.
  // Neither the elbow nor the wrist comes within four pixels of the pin.
  for (const [from, to] of [
    [0, 0],
    [-2, 2],
  ]) {
    for (const drift of [0, -7, 11]) {
      const start = state(10, 26.5, from, to);
      const end = state(42 + drift, 26.5 + drift, from, to);
      assert.deepEqual(contacts(p, start), []);
      assert.deepEqual(contacts(p, end), []);
      for (const [a, b] of [
        [start, end],
        [end, start],
      ]) {
        const hits = contacts(p, b, a);
        assert.deepEqual(
          hits.map((h) => [h.part, h.swept]),
          [["lower", true]],
          "missed forearm crossing",
        );
        close(hits[0].penetration, 0.35, 0.011);
      }
    }
  }
  // A parallel path just beyond the sum of radii and a co-moving pin must stay clear.
  assert.deepEqual(contacts(p, state(42, 26.5, 0.36, 2), state(10, 26.5, 0.36, 2)), []);
  assert.deepEqual(contacts(p, state(42, 58.5, 0, 0), state(10, 26.5, 0, 0)), []);
  // A slow, shallow graze at x=10.25 is still a hit. It lasts less than a tenth of the frame.
  assert.equal(contacts(p, state(11, 10.25, 0.347, 2), state(10, 10.25, 0.347, 2))[0]?.swept, true);
});

test("Capsule pairs handle skew, parallel and degenerate segments", () => {
  for (const [a, b, c, d, expected] of [
    [[0, 0, 0], [0, 10, 0], [-5, 5, 1], [5, 5, 1], 1],
    [[0, 0, 0], [0, 10, 0], [2, 4, 0], [2, 9, 0], 2],
    [[0, 1, 2], [0, 1, 2], [3, 5, 2], [3, 5, 2], 5],
    [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], 1],
  ] as [Vec, Vec, Vec, Vec, number][]) {
    const [q, r] = pair(a, b, c, d);
    close(length(sub(q, r)), expected);
  }
});

test("A crossing bends around a torso on the same side both ways and keeps the original keys", () => {
  const p = puppet();
  p.rig!.arm.root = [16, 16];
  p.volumes = { chest: { a: [23, 16, 0], b: [23, 24, 0], radius: 3 } };
  animate(p, "hit", {
    durations: Array(16).fill(60),
    keys: {
      ik3: {
        arm: [
          [0, 23, 16, -7],
          [8, 23, 16, 7],
        ],
      },
    },
  });
  verify(p);
  assert.ok(arm(p, 12).end[0] < 20);
  assert.deepEqual(arm(p, 4).end, arm(p, 12).end);
  for (let i = 0; i < 16; i++) {
    assert.deepEqual(contacts(p, state(p, i), state(p, (i + 15) % 16)), []);
    close(arm(p, i).miss, 0);
  }
  assert.deepEqual(arm(p, 4).space!.avoided, ["chest"]);
  assert.deepEqual(arm(p, 8).end, [23, 16]);
  const q = structuredClone(p);
  for (const i of [6, 4, 0, 9, 13, 7]) assert.deepEqual(arm(q, i), arm(p, i));
  p.volumes.chest.exclude = ["arm"];
  assert.deepEqual(arm(p, 4).end, [23, 16]);
});

test("A held spatial target can turn in place at a contact without unwanted wrist jumps", () => {
  const p = puppet();
  p.volumes = { chest: { a: [24, 16, 0], radius: 2 } };
  animate(p, "hit", {
    keys: {
      ik3: {
        arm: [
          [0, 24, 16, 0, 0],
          [4, 24, 16, 0, 60],
        ],
      },
    },
  });
  for (let i = 0; i < 8; i++) {
    assert.deepEqual(arm(p, i).end, [24, 16]);
    assert.equal(arm(p, i).space!.avoided, undefined);
    assert.ok(contacts(p, state(p, i)).some((c) => c.other === "chest"));
  }
  assert.equal(arm(p, 2).angle, 30);
  assert.equal(arm(p, 6).angle, 30);
});

test("A two-frame crossing reports swept collisions, including frame zero, even when both endpoint poses are clean", () => {
  const p = puppet();
  p.volumes = { chest: { a: [23, 16, 0], radius: 2 } };
  animate(p, "hit", {
    durations: [60, 80],
    keys: {
      ik3: {
        arm: [
          [0, 23, 16, -7],
          [1, 23, 16, 7],
        ],
      },
    },
  });
  const r = new Renderer(() => p);
  for (const i of [0, 1]) assert.equal(contacts(p, state(p, i)).length, 0);
  const m = motion(r, p, "hit")!;
  assert.deepEqual(m.limbs.arm.collisions, [0, 1]);
  assert.ok(m.spatial!.collisions.worst.every((h) => h.swept));
  assert.deepEqual(m.limbs.arm.jumps, [0, 1]);
  const scene = newProject({ id: "scene", width: 48, height: 48, palette: {} });
  animate(scene, "show", {
    durations: [60, 80],
    actors: [{ project: "test", animation: "hit", x: 0, y: 0, flip: true }],
  });
  const audit = sceneAnalysis(r, scene, "show")![0].spatial!;
  assert.equal(audit.collisions.count, m.spatial!.collisions.count);
  assert.deepEqual(audit.jumps, m.spatial!.jumps);
});

test("Limb self-collision uses depth. An absolute target inside a body volume remains inspectable", () => {
  const p = puppet();
  p.layers.push({ name: "other", ops: [] });
  p.rig!.other = { ...p.rig!.arm, root: [30, 16] };
  animate(p, "hit", { keys: { ik3: { arm: [[0, 24, 16, 0]], other: [[0, 24, 16, 0]] } } });
  assert.ok(contacts(p, state(p)).some((h) => h.otherPart === "lower"));
  p.rig!.other.collisionRadius = 0;
  assert.deepEqual(contacts(p, state(p)), []);
  p.volumes = { head: { a: [24, 16, 0], radius: 2 } };
  const pose = arm(p);
  assert.deepEqual(pose.end, [24, 16]);
  assert.ok(contacts(p, state(p)).some((h) => h.other === "head" && h.part === "lower"));
  p.volumes.head.a[2] = 30;
  assert.deepEqual(contacts(p, state(p)), []);
});

test("A sudden elbow step below 90 degrees is marked while pure torso translation is ignored", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  animate(p, "hit", {
    keys: {
      interpolation: "step",
      fk: {
        arm: [
          [0, 0, 45],
          [3, 55, 45],
          [4, 0, 45],
        ],
      },
    },
  });
  const m = motion(r, p, "hit")!;
  assert.deepEqual(m.limbs.arm.abrupt, []);
  assert.deepEqual(m.limbs.arm.jumps, [3, 4]);
  assert.ok(m.spatial!.jumps.worst.some((j) => j.point === "joint" && j.ms === 60));
  animate(p, "hit", {
    keys: {
      fk: { arm: [[0, 0, 45]] },
      bones: {
        chest: [
          [0, 0, 0, 0],
          [4, 12, 0, 0],
        ],
      },
    },
  });
  assert.equal(motion(r, p, "hit")!.limbs.arm.jumps, undefined);
});

test("Rendered layer bias is separate from the spatial target, and sudden hand visibility changes are flagged", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  p.layers[1].z = -3;
  animate(p, "hit", {
    keys: {
      interpolation: "step",
      ik3: {
        arm: [
          [0, 27, 17, 2],
          [4, 27, 17, 6],
        ],
      },
    },
  });
  assert.equal(arm(p).drawnZ![2], -1);
  assert.equal(arm(p).depth!.z[2], 2);
  assert.deepEqual(motion(r, p, "hit")!.limbs.arm.visibilityPops, [0, 4]);
});

test("Turn and spatial controls survive capture, mixed 2D pose plans, cuts and a shorter destination rig", () => {
  const p = puppet();
  animate(p, "hit", { keys: { turn: { chest: [[0, 30, 10]] } } });
  animate(p, "flat", { durations: [60], keys: { ik: { arm: [[0, 28, 21]] } } });
  capture(p, "hit", 0, "hi");
  capture(p, "flat", 0, "lo");
  assert.deepEqual(p.poses!.hi.ik3!.arm, [30, 16, 6, 0]);
  posePlan(p, "loop", {
    stage: "block",
    frames: 4,
    ms: 60,
    main: [
      { frame: 0, pose: "lo" },
      { frame: 2, pose: "hi" },
    ],
  });
  posePlan(p, "loop", { stage: "tween" });
  assert.deepEqual(joints(p, "loop", 1).limbs.get("arm")!.space!.target, [29, 18.5, 3]);
  assert.deepEqual(p.animations.loop.keys!.turn!.chest, [
    [0, 0, 0],
    [2, 30, 10],
  ]);
  transition(p, "bridge", { from: "flat", to: "hit", frames: 1, ms: 60, bridgeOnly: true });
  assert.deepEqual(p.animations.bridge.keys!.turn!.chest[1], [1, 15, 5]);
  assert.deepEqual(joints(p, "bridge", 1).limbs.get("arm")!.space!.target, [29, 18.5, 3]);
  verify(p);
  const dst = puppet();
  dst.rig!.arm.upper = dst.rig!.arm.lower = 4;
  transfer(p, dst, { sourceAnimation: "hit", animation: "short" });
  verify(dst);
  assert.deepEqual(dst.animations.short.keys!.turn, p.animations.hit.keys!.turn);
  const s = joints(dst, "short", 0).limbs.get("arm")!;
  close(s.space!.target[2] - s.depth!.z[0], (6 - arm(p).depth!.z[0]) / 2);
  assert.ok(!dst.animations.short.keys!.ik!.arm);
});

test("3D foot locks trade depth for exact contact and survive a driver switch", () => {
  const p = puppet();
  p.rig!.arm.kind = "leg";
  animate(p, "hit", {
    ground: { y: 33 },
    keys: { ik3: { arm: [[0, 18, 32, 12]] }, locks: { arm: [{ start: 0, end: 7, x: 18 }] } },
  });
  verify(p);
  assert.deepEqual(arm(p).end, [18, 32]);
  assert.equal(arm(p).space!.depthAdjusted, true);
  assert.deepEqual(motion(new Renderer(() => p), p, "hit")!.limbs.arm.lockMiss, []);
  animate(p, "hit", { targets: { arm: [[18, 32]] } });
  verify(p);
  assert.equal(arm(p).space, undefined);
});

test("A planar shoulder layer foreshortens and sorts each side of the chest independently, even edge-on", () => {
  const p = puppet();
  p.layers[0].plane = true;
  p.layers[1].visible = false;
  p.layers.push({ name: "stripe", z: 0, ops: ["line A 15 16 33 16"] });
  animate(p, "hit", {
    keys: {
      turn: {
        chest: [
          [0, 60],
          [4, 90],
        ],
      },
    },
  });
  verify(p);
  const r = new Renderer(() => p);
  const solo = r.frame(p, "hit", 0, "body");
  assert.equal(solo.get(19, 16), 0);
  assert.ok(solo.get(20, 16));
  assert.equal(r.layerIds(p, "hit", 0)[16 * 48 + 21], p.layers.findIndex((l) => l.name === "stripe") + 1);
  assert.equal(r.layerIds(p, "hit", 0)[16 * 48 + 27], 1);
  const edge = r.frame(p, "hit", 4, "body");
  assert.ok(edge.get(24, 16));
  assert.equal(edge.get(25, 16), 0);
});

test("The IK solver tests exact pitch boundaries and reports unattainable tilt without stretching", () => {
  const p = puppet();
  p.rig!.arm.depthLimits = { upper: [17, 17] };
  animate(p, "hit", { keys: { ik3: { arm: [[0, 28, 16, 0]] } } });
  close(arm(p).depth!.tilt[0], 17);
  close(arm(p).miss, 0);
  p.rig!.arm.depthLimits = { upper: [-20, 20], lower: [-20, 20] };
  animate(p, "hit", { keys: { ik3: { arm: [[0, 18, 16, 16]] } } });
  const s = arm(p);
  assert.ok(s.limited && s.miss > 1);
  close(s.depth!.tilt[0], 20);
  close(s.depth!.tilt[1], 20);
  const [root, joint, end] = points(s);
  close(length(sub(root, joint)), 8);
  close(length(sub(end, joint)), 8);
});

test("A narrow radius reports additional contacts at half ink width without changing the authored poses", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  p.rig!.arm.collisionRadius = 0.25;
  p.rig!.arm.width = 6;
  p.volumes = { wall: { a: [32, 16, 6], radius: 1 } };
  const before = structuredClone(arm(p)),
    m = motion(r, p, "hit")!;
  assert.equal(m.spatial!.collisions.count, 0);
  assert.deepEqual(m.spatial!.clearance!.frames, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(arm(p), before);
  p.rig!.arm.collisionRadius = 0;
  assert.equal(motion(r, p, "hit")!.spatial, undefined);
});

test("Changing the bend side reverses an explicit pole but preserves a spatial wrist", () => {
  const p = puppet(),
    initial = arm(p);
  animate(p, "hit", { articulation: { arm: [{ frame: 0, bend: "left" }] } });
  assert.deepEqual(initial.end, arm(p).end);
  assert.deepEqual(initial.space!.target, arm(p).space!.target);
  assert.ok(initial.joint[1] > initial.root[1] && arm(p).joint[1] < arm(p).root[1]);
});

test("Explicit unreachable goals and illegal or conflicting channels are reported", () => {
  const p = puppet();
  p.rig!.arm.depthLimits = { flex: [0, 80] };
  animate(p, "hit", { keys: { ik3: { arm: [[0, 18, 16, 1]] } } });
  close(arm(p).depth!.flex, 80);
  assert.ok(arm(p).limited && arm(p).miss > 1);
  const invalid: Keys[] = [
    { ik3: { arm: [[0, 4, 5]] } },
    {
      ik3: {
        arm: [
          [1, 1, 1, 1],
          [1, 1, 1, 1],
        ],
      },
    },
    { turn: { missing: [[0, 10, 10]] } },
    { turn: { hips: [[8, 10]] } },
    { depth: { arm: [[0, 1, 2, 3]] } },
    { ik3: { missing: [[0, 1, 2, 3]] } },
  ];
  for (const keys of invalid) {
    const v = puppet();
    animate(v, "hit", { keys });
    assert.throws(() => verify(v));
  }
  assert.throws(() =>
    animate(p, "hit", { keys: { ik3: { arm: [[0, 18, 16, 0]] }, ik: { arm: [[0, 18, 16]] } } }),
  );
  const q = puppet();
  q.volumes = { test: { a: [10, 10, 0], bone: "oops", radius: 3 } };
  assert.throws(() => verify(q), /volume bone/);
  q.volumes = {};
  q.rig!.arm.pole = [0, 0, 0];
  assert.throws(() => verify(q), /pole/);
});
