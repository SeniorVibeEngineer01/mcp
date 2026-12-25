import assert from "node:assert/strict";
import test from "node:test";
import { animate, newProject, projectSchema, validate, type Project } from "../src/model.js";
import { joints } from "../src/limbs.js";
import { capture, insertArticulation, insertPoses, transfer } from "../src/library.js";
import { transition } from "../src/transition.js";
import { balanceArms } from "../src/arms.js";
import { armReview } from "../src/arm-review.js";
import { motion } from "../src/motion.js";
import { Renderer } from "../src/render.js";
import { inspectClip, reviewFrames, Reviews } from "../src/review.js";
import { sceneAnalysis } from "../src/scene.js";
import { articulationAt } from "../src/hands.js";

function puppet() {
  const p = newProject({
    id: "courier",
    width: 48,
    height: 48,
    palette: { A: "121518", B: "665543", C: "c89675", D: "ffe5cb" },
    layers: [
      { name: "coat", ops: ["box B 14 21 10 12"] },
      { name: "head", ops: ["box D 15 11 11 10", "dot A 23 15"] },
      { name: "arm", ops: [] },
      { name: "lamp", pivot: [34, 17], ops: ["line D 34 17 34 23"] },
    ],
  });
  p.rig = {
    arm: {
      kind: "arm",
      root: [21, 24],
      parent: "coat",
      upper: 10,
      lower: 11,
      width: 5,
      bend: "right",
      colors: "ABCD",
      held: "lamp",
    },
  };
  p.animations.base.targets = { arm: [[31, 12]] };
  animate(p, "lift", {
    durations: [80, 80, 80],
    keys: {
      ik: {
        arm: [
          [0, 31, 12],
          [1, 31, 18],
          [2, 31, 25],
        ],
      },
    },
  });
  return p;
}
const check = (p: Project) => validate(projectSchema.parse(p), () => p);
const pose = (p: Project, i = 0, key = "lift") => joints(p, key, i).limbs.get("arm")!;

test("Frame-local limb checks match isolated layers and never reuse a cel in the next pose", () => {
  const p = puppet();
  const clip = p.animations.lift;
  clip.layerCels = { arm: { "1": ["dot - 21 24"] } };
  clip.tracks.coat = [
    [0, 0],
    [1, 1, 7],
    [0, 0],
  ];
  const reference = new Renderer(() => p);
  const seen: string[] = [];
  class CountingRenderer extends Renderer {
    override frame(...args: Parameters<Renderer["frame"]>) {
      if (args[3]) seen.push(args[3]);
      return super.frame(...args);
    }
  }
  const poses = clip.durations.map((_, i) => joints(p, "lift", i).limbs);
  const visited: number[] = [];
  const r = new CountingRenderer(() => p);
  armReview(r, p, "lift", poses, undefined, (i, owners, solo) => {
    visited.push(i);
    assert.deepEqual(
      owners,
      reference.layerIds(p, "lift", i, () => {}),
    );
    for (const name of ["arm", "coat", "lamp"]) {
      const layer = solo(name);
      assert.equal(solo(name), layer);
      assert.deepEqual(layer.data, reference.frame(p, "lift", i, name).data);
    }
  });
  assert.deepEqual(visited, [0, 1, 2]);
  assert.ok(!seen.includes("arm"));
  assert.equal(seen.filter((x) => x === "coat").length, 1);
});

test("A reachable grip can still hide the eye. Compare every frame and keep the original and other clips untouched", () => {
  const p = puppet(),
    r = new Renderer(() => p),
    reviews = new Reviews();
  const copy = structuredClone(p);
  const before = inspectClip(r, p, "lift");
  reviews.record(before);
  const m = before.data!.motion!;
  assert.deepEqual(m.arms!.faces.head, { points: [[23, 15]], estimated: true });
  assert.deepEqual(m.arms!.byArm.arm.eye, { count: 2, ranges: [[0, 1]] });
  assert.deepEqual(m.arms!.byArm.arm.highElbow.ranges, [[1, 2]]);
  assert.deepEqual(m.limbs.arm.grip, []);
  assert.deepEqual(m.arms!.handCoveredBy.arm.lamp, [0, 1, 2]);
  assert.deepEqual(m.limbs.arm.unreachable, []);
  const { best, data } = balanceArms(r, p, "lift", { shoulder: 2 });
  assert.deepEqual(p, copy);
  assert.equal(data.variants.length, 4);
  assert.equal(data.variants[data.recommended].bend.arm, "left");
  assert.deepEqual(best.rig, p.rig);
  assert.equal(best.animations.base, p.animations.base);
  check(best);
  const after = inspectClip(r, best, "lift");
  assert.deepEqual(reviews.missing(after), ["preview", "skeleton", "analysis"]);
  const report = after.data!.motion!.arms!.byArm.arm;
  assert.equal(report.eye.count + report.face.count + report.highElbow.count, 0);
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(pose(best, i).end, pose(p, i).end);
    assert.deepEqual(r.frame(p, "lift", i, "lamp").data, r.frame(best, "lift", i, "lamp").data);
  }
  assert.equal(balanceArms(r, best, "lift", { shoulder: 2 }).best, best);
});

test("A reflected actor reports self-occlusion at scene times including repeated and offset frames", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  const scene = newProject({ id: "yard", width: 64, height: 64, layers: [], palette: {} });
  animate(scene, "night", {
    durations: Array(8).fill(40),
    actors: [{ project: p.id, animation: "lift", offsetMs: 80, x: 1, y: 3, flip: true }],
  });
  const arms = sceneAnalysis(r, scene, "night")![0].arms!;
  assert.deepEqual(arms.byArm.arm.eye.ranges, [
    [0, 1],
    [4, 7],
  ]);
  assert.ok(arms.focus[0] < 2 || arms.focus[0] >= 4);
  assert.deepEqual(arms.byArm.arm.highElbow.ranges, [
    [0, 3],
    [6, 7],
  ]);
});

test("Pose plans hold a discrete elbow choice while interpolating the shoulder", () => {
  const p = puppet(),
    a = p.animations.lift;
  a.durations = Array(8).fill(80);
  a.articulation = {
    arm: [
      { frame: 0, bend: "right", shoulder: 0, upper: 1, lower: 1 },
      { frame: 4, bend: "left", shoulder: 2, upper: 1, lower: 1 },
    ],
  };
  a.posePlan = {
    stage: "tween",
    main: [
      { frame: 0, pose: "a" },
      { frame: 4, pose: "b" },
    ],
    breakdowns: [],
  };
  assert.equal(articulationAt(a, "arm", 3).bend, "right");
  assert.equal(articulationAt(a, "arm", 3).shoulder, 1.5);
  assert.equal(articulationAt(a, "arm", 7).bend, "left");
  assert.throws(() => balanceArms(new Renderer(() => p), p, "lift"), /authored elbow/);
});

test("Face probes follow the painted head, top owner and cels, even when the ink is identical", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  const head = p.layers[1];
  head.name = "helmet";
  head.eyes = [[23, 15]];
  head.pivot = [23, 15];
  head.rotation = "stable";
  animate(p, "lift", {
    tracks: {
      helmet: [
        [0, 0, 45],
        [0, 0, -12],
        [0, 0, 12],
      ],
    },
    cels: { "0": ["dot A 23 15"] },
  });
  check(p);
  const get = () => motion(r, p, "lift")!.arms!;
  assert.equal(get().faces.helmet.estimated, false);
  assert.deepEqual(get().byArm.arm.eye.ranges, [[1, 1]]);
  animate(p, "lift", { tracks: { helmet: [[0, 0, 45], false, [0, 0, 12]] } });
  assert.equal(get().byArm.arm.eye.count, 0);
  head.eyes = [[51, 15]];
  assert.throws(() => check(p), /Eye outside/);
  head.eyes = [];
  assert.deepEqual(get().faces, {});
});

test("Whole-clip selection compares both arms together and keeps authored hand changes", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  p.layers.unshift({ name: "rear", ops: [] });
  p.rig!.rear = {
    ...p.rig!.arm,
    root: [17, 24],
    held: undefined,
    hand: "palm",
    hands: { palm: { grid: "CC" }, fist: { grid: "DDD" } },
  };
  animate(p, "lift", {
    targets: { rear: [[31, 24]] },
    articulation: { rear: [{ frame: 1, hand: "fist", lower: 0.9 }] },
  });
  const { data, best } = balanceArms(r, p, "lift");
  assert.equal(data.variants.length, 4);
  assert.equal(data.variants[data.recommended].highElbow, 0);
  assert.equal(pose(best).angle, pose(p).angle);
  assert.equal(joints(best, "lift", 0).limbs.get("rear")!.hand!.name, "palm");
  assert.equal(joints(best, "lift", 2).limbs.get("rear")!.hand!.name, "fist");
  assert.equal(best.animations.lift.articulation!.rear.at(-1)!.lower, 0.9);
  assert.throws(() => balanceArms(r, p, "lift", { arms: ["arm", "arm"] }), /distinct/);
  assert.throws(() => balanceArms(r, p, "lift", { arms: ["coat"] }), /active IK/);
  check(best);
});

test("Do not change wrist positions, introduce new limits, flip authored elbows, or override FK", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  p.rig!.arm.swing = [-180, -110];
  const result = balanceArms(r, p, "lift");
  assert.equal(result.best, p);
  assert.ok(result.data.variants[1].blocked.includes("arm.limited"));
  assert.ok(result.data.variants[1].blocked.includes("arm.wrist"));
  animate(p, "lift", { articulation: { arm: [{ frame: 1, bend: "left" }] } });
  assert.throws(() => balanceArms(r, p, "lift"), /authored elbow/);
  animate(p, "lift", { articulation: { arm: [{ frame: 1, shoulder: 1 }] } });
  assert.throws(() => balanceArms(r, p, "lift", { shoulder: 2 }), /shoulder keys/);
  animate(p, "wave", { durations: [80], keys: { fk: { arm: [[0, -180, 0]] } } });
  assert.throws(() => balanceArms(r, p, "wave"), /active IK/);
  assert.throws(() => balanceArms(r, p, "lift", { shoulder: 4 }));
});

test("An overhead reach, a tilted torso and a hidden arm do not trigger the raised-elbow warning", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  p.layers[0].pivot = [21, 24];
  animate(p, "wave", {
    durations: [80, 80, 80],
    tracks: { coat: [[0, 0, 0], [0, 0, 180], false] },
    targets: {
      arm: [
        [21, 3],
        [31, 24],
        [31, 25],
      ],
    },
  });
  const report = motion(r, p, "wave")!;
  assert.deepEqual(report.limbs.arm.hidden, [2]);
  assert.equal(report.arms!.byArm.arm.highElbow.count, 0);
  animate(p, "long", {
    durations: Array(78).fill(70),
    targets: { arm: Array.from({ length: 78 }, (_, i) => (i === 41 ? [31, 18] : [37, 32])) },
  });
  const focus = motion(r, p, "long")!.arms!.focus;
  assert.deepEqual(focus, [41]);
  const sheet = reviewFrames("long", p.animations.long, focus);
  for (const i of [0, 41, 77]) assert.ok(sheet.includes(i));
  assert.equal(sheet.length, 16);
});

test("Elbow selection and shoulder follow stay local, preserve the grip and survive saved poses", () => {
  const p = puppet();
  const original = pose(p);
  animate(p, "lift", { articulation: { arm: [{ frame: 0, bend: "left", shoulder: 2 }] } });
  check(p);
  const lifted = pose(p);
  assert.ok(lifted.joint[1] > original.joint[1]);
  assert.deepEqual(lifted.root, [21, 22]);
  assert.deepEqual(lifted.end, original.end);
  assert.deepEqual(pose(p, 2).root, [21, 24]);
  assert.deepEqual(pose(p, 0, "base"), original);
  const marks = [{ frame: 0, pose: "up" }];
  capture(p, "lift", 0, "up");
  animate(p, "copy", {
    durations: [80],
    keys: insertPoses(p, "copy", marks),
    articulation: insertArticulation(p, "copy", marks),
  });
  check(p);
  assert.deepEqual(pose(p, 0, "copy"), lifted);
  transition(p, "bridge", { from: "lift", to: "copy", frames: 2 });
  assert.deepEqual(pose(p, 0, "bridge"), lifted);
  const dst = puppet();
  transfer(p, dst, { sourceAnimation: "lift", animation: "retarget" });
  check(dst);
  assert.deepEqual(pose(dst, 0, "retarget"), lifted);
  animate(p, "lift", { articulation: { arm: [] } });
  assert.deepEqual(pose(p), original);
});

test("Shoulder follows a tilted torso, arm limits mirror, explicit angles win and legs reject arm controls", () => {
  const p = puppet(),
    def = p.rig!.arm;
  p.layers[0].pivot = [21, 24];
  animate(p, "tilt", {
    durations: [100],
    tracks: { coat: [[0, 0, 90]] },
    targets: { arm: [[33, 24]] },
    articulation: { arm: [{ frame: 0, shoulder: 2 }] },
  });
  assert.deepEqual(pose(p, 0, "tilt").root, [23, 24]);
  animate(p, "fk", { durations: [80], keys: { fk: { arm: [[0, 95, 170]] } } });
  assert.equal(pose(p, 0, "fk").limited, false);
  def.humanFacing = "right";
  assert.equal(pose(p, 0, "fk").limited, true);
  def.humanFacing = "left";
  animate(p, "fk", { keys: { fk: { arm: [[0, 95, 140]] } } });
  assert.equal(pose(p, 0, "fk").limited, false);
  animate(p, "fk", { keys: { fk: { arm: [[0, -95, 120]] } } });
  assert.equal(pose(p, 0, "fk").limited, true);
  def.swing = [-100, 100];
  assert.equal(pose(p, 0, "fk").limited, false);
  check(p);
  animate(p, "fk", { articulation: { arm: [{ frame: 0, shoulder: 1 }] } });
  assert.throws(() => check(p), /IK target/);
  def.kind = "leg";
  assert.throws(() => check(p), /limits require an arm/);
  delete def.humanFacing;
  assert.throws(() => check(p), /controls require an arm/);
});
