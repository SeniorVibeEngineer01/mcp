import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, projectSchema, validate } from "../src/model.js";
import { joints } from "../src/limbs.js";
import { Renderer } from "../src/render.js";
import { motion } from "../src/motion.js";
import { transition } from "../src/transition.js";
import { rgba } from "../src/pixels.js";

function fixture() {
  const p = newProject({
    id: "hand",
    width: 32,
    height: 32,
    palette: { A: "fedcba", B: "f50000", C: "00ff00" },
    layers: [
      { name: "body", ops: ["box B 10 5 5 14"] },
      { name: "arm", ops: [] },
      { name: "front", ops: ["dot B 0 0"] },
    ],
  });
  p.rig = {
    arm: {
      parent: "body",
      kind: "arm",
      root: [12, 6],
      upper: 5,
      lower: 5,
      bend: "right",
      width: 3,
      colors: "AAAA",
      tip: "A",
      variants: {
        fist: {
          tip: "CC/C.",
          tipPivot: [0, 0],
          upperArt: { width: 5, colors: "BBBB" },
          lowerArt: { grid: "ACA/ACA/ACA" },
        },
      },
    },
  };
  animate(p, "pose", {
    durations: [80, 80, 80, 80],
    targets: { arm: [[12, 16]] },
    looks: { arm: { "1": "fist", "3": "default" } },
    orders: { 2: ["arm", "body"], 3: [] },
  });
  validate(projectSchema.parse(p), () => p);
  return p;
}
test("Limb variants, transparent segment grids, stable layer identity and sparse order keys", () => {
  const p = fixture(),
    r = new Renderer(() => p);
  assert.equal(r.frame(p, "pose", 0).get(12, 16), rgba(p.palette.A));
  const f = r.frame(p, "pose", 1);
  assert.equal(f.get(13, 16), rgba(p.palette.C));
  assert.equal(f.get(12, 13), rgba(p.palette.C));
  assert.equal(f.get(10, 9), rgba(p.palette.B));
  assert.equal(r.layerIds(p, "pose", 2)[16 * 32 + 12], 1);
  assert.equal(r.layerIds(p, "pose", 3)[16 * 32 + 12], 2);
  assert.deepEqual(motion(r, p, "pose")!.limbs.arm.occluded, [2]);
  animate(p, "rest", { durations: [80], targets: { arm: [[12, 16]] } });
  transition(p, "all", { from: "pose", to: "rest", frames: 2 });
  for (let i = 0; i < 4; i++) assert.deepEqual(r.frame(p, "all", i).data, r.frame(p, "pose", i).data);
  p.animations.pose.orders![2] = ["arm", "arm"];
  assert.throws(() => validate(p, () => p), /order/);
});
test("Shoe pivot sets the active sole for locked poses and invalid styles fail validation", () => {
  const p = fixture();
  p.rig!.arm.kind = "leg";
  p.rig!.arm.variants!.fist.tip = "C/C/C";
  animate(p, "pose", {
    ground: { y: 16, advanceX: 0 },
    keys: { locks: { arm: [{ start: 0, end: 3, x: 12 }] } },
  });
  assert.equal(joints(p, "pose", 0).limbs.get("arm")!.end[1], 15);
  assert.equal(joints(p, "pose", 1).limbs.get("arm")!.end[1], 14);
  assert.deepEqual(motion(new Renderer(() => p), p, "pose")!.limbs.arm.lockMiss, []);
  p.animations.pose.looks!.arm[1] = "missing";
  assert.throws(() => validate(p, () => p), /look/);
  p.rig!.arm.variants!.fist.tip = "X";
  assert.throws(() => validate(p, () => p), /color/);
});
