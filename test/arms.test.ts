import assert from "node:assert/strict";
import test from "node:test";
import { animate, newProject, projectSchema, validate, type Project } from "../src/model.js";
import { joints } from "../src/limbs.js";
import { capture, insertArticulation, insertPoses, transfer } from "../src/library.js";
import { transition } from "../src/transition.js";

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
