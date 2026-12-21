import test from "node:test";
import assert from "node:assert/strict";
import { gait } from "../src/gait.js";
import { joints, solve } from "../src/limbs.js";
import { animate, newProject, validate, projectSchema, type Project } from "../src/model.js";
import { motion } from "../src/motion.js";
import { Renderer } from "../src/render.js";
import { sceneAnalysis } from "../src/scene.js";
import { travel } from "../src/timing.js";
import { footPixels, rolledFoot } from "../src/feet.js";
import { capture, transfer } from "../src/library.js";
import { transition } from "../src/transition.js";

function puppet(left = false) {
  const p = newProject({
    id: "stepper",
    width: 64,
    height: 64,
    palette: { A: "17171c", B: "347695", C: "77abcd", D: "99eff0" },
    layers: [
      { name: "body", ops: ["box B 25 12 14 21"] },
      { name: "near", ops: [] },
      { name: "far", ops: [] },
    ],
  });
  const leg = {
    kind: "leg" as const,
    parent: "body",
    upper: 11,
    lower: 11,
    width: 3,
    bend: left ? ("left" as const) : ("right" as const),
    colors: "ABCD",
    tip: ".BAAA../ABCCAAD/AAAAAAA",
    softness: 3,
  };
  p.rig = { near: { ...leg, root: [31, 30] }, far: { ...leg, root: [33, 30] } };
  p.bones = { root: { pivot: [32, 30], layers: ["body"] } };
  return p;
}

const walk = {
  action: "walk" as const,
  root: "root",
  legs: ["near", "far"],
  groundY: 50,
  frames: 12,
  ms: 60,
  advanceX: 1.5,
};
const check = (p: Project, key: string) => motion(new Renderer(() => p), p, key)!.limbs;

test("Roll and fractional travel survive retargeting. Blends keep original frames and never sink a toe", () => {
  const p = puppet();
  gait(p, "walk", { ...walk, footRoll: true });
  gait(p, "run", { ...walk, action: "run", footRoll: true });
  transfer(p, p, { sourceAnimation: "walk", animation: "copy" });
  const cut = transition(p, "bridge", { from: "walk", to: "run", frames: 5 });
  validate(p, () => p);
  const r = new Renderer(() => p);
  assert.equal(p.animations.copy.ground!.advanceX, 1.5);
  for (let i = 0; i < walk.frames; i++) {
    const frame = r.frame(p, "walk", i).data;
    assert.deepEqual(frame, r.frame(p, "copy", i).data);
    assert.deepEqual(frame, r.frame(p, "bridge", i).data);
    assert.deepEqual(r.frame(p, "run", i).data, r.frame(p, "bridge", cut.secondClip + i).data);
  }
  for (const name of walk.legs) assert.deepEqual(check(p, "bridge")[name].below, []);
});

test("Soft IK eases the final knee extension, keeps real reach errors and exact contacts", () => {
  const hard = { upper: 10, lower: 10, bend: "right" as const },
    soft = { ...hard, softness: 3 };
  const at = (d: number, chain: typeof hard, exact = false) => solve([0, 0], [0, d], chain, 0, exact);
  const step = (chain: typeof hard) => Math.abs(at(19, chain).joint[0] - at(20, chain).joint[0]);
  assert.equal(step(hard), 3);
  assert.ok(step(soft) < step(hard));
  assert.deepEqual(at(17, soft), at(17, hard));
  assert.deepEqual(at(20, soft, true), at(20, hard));
  assert.deepEqual(at(20, soft).requested, [0, 20]);
  assert.equal(at(20, soft).miss, 0);
  assert.equal(at(21, soft).miss, 1);
  assert.deepEqual(at(23, soft).joint, at(23, hard).joint);
  assert.deepEqual(at(23, soft).requested, [0, 23]);
  const p = puppet();
  animate(p, "pose", { durations: [80], keys: { ik: { near: [[0, 31, 52]] } } });
  assert.deepEqual(joints(p, "pose", 0).limbs.get("near")!.requested, [31, 52]);
  capture(p, "pose", 0, "extended");
  assert.deepEqual(p.poses!.extended.ik.near, [31, 52, 0]);
  animate(p, "pose", { ground: { y: 53, advanceX: 0 } });
  assert.deepEqual(joints(p, "pose", 0).limbs.get("near")!.end, [31, 52]);
  p.rig!.near.softness = 24;
  assert.throws(() => validate(p, () => p), /Softness/);
});

test("A grip takes precedence over softness only while the prop is in the clip", () => {
  const p = puppet();
  p.layers.push({ name: "lantern", ops: ["dot B 31 50"], pivot: [31, 50], onlyIn: ["held"] });
  const arm = p.rig!.near;
  arm.kind = "arm";
  arm.held = "lantern";
  for (const key of ["held", "empty"])
    animate(p, key, { durations: [80], keys: { ik: { near: [[0, 31, 52]] } } });
  validate(p, () => p);
  assert.deepEqual(joints(p, "held", 0).limbs.get("near")!.end, [31, 52]);
  assert.deepEqual(check(p, "held").near.grip, []);
  assert.notDeepEqual(joints(p, "empty", 0).limbs.get("near")!.end, [31, 52]);
});

test("The supporting texel stays planted and a solid sole has no pinholes throughout the roll", () => {
  for (const sign of [-1, 1]) {
    const leg = puppet(sign < 0).rig!.near;
    leg.tip = "AAAAA/ABBBA/AAAAA";
    for (let i = -75; i <= 75; i++) {
      const pose = rolledFoot(leg, i * sign);
      const art = footPixels(leg, pose);
      const has = (x: number, y: number) => art.some((p) => p.x === x && p.y === y);
      assert.equal(pose.pivotX + pose.shift, sign * (i < 0 ? -2 : i === 0 ? 0 : i <= 26 ? 1 : 2) || 0);
      assert.ok(has(pose.pivotX, pose.down));
      assert.ok(art.every((p) => p.y <= pose.down));
      for (const { x, y } of art) {
        if (has(x + 2, y) && has(x + 1, y + 1) && has(x + 1, y - 1)) assert.ok(has(x + 1, y));
      }
    }
  }
});

test("Rolling the boot moves the ankle through each stance without moving its footprint", () => {
  for (const sign of [-1, 1])
    for (const action of ["walk", "run"] as const) {
      const p = puppet(sign < 0),
        advance = sign * walk.advanceX;
      gait(p, action, { ...walk, action, advanceX: advance, footRoll: true });
      validate(p, () => p);
      const r = new Renderer(() => p),
        data = check(p, action);
      for (const k of walk.legs) {
        assert.deepEqual(data[k].slip, []);
        assert.deepEqual(data[k].lockMiss, []);
        assert.deepEqual(data[k].below, []);
        assert.deepEqual(data[k].unreachable, []);
        const indices = data[k].contacts;
        const frames = indices.map((i) => joints(p, action, i).limbs.get(k)!);
        assert.deepEqual([...new Set(frames.map((v) => v.foot!.pivot))], ["heel", "flat", "ball", "toe"]);
        const start = p.animations[action].keys!.locks![k][0].x;
        assert.ok(frames.some((v) => v.foot!.shift !== 0));
        for (const [j, v] of frames.entries()) {
          const i = indices[j],
            foot = v.foot!;
          assert.equal(v.end[0] - foot.shift + travel(advance, indices[0], i, 12), start);
          assert.equal(v.end[1] + foot.down, 50);
          assert.ok(r.frame(p, action, i, k).get(v.end[0] + foot.pivotX, 50));
        }
      }
    }
});

test("Scene pins correct real displacement in both orientations without cancelling toe-off", () => {
  const p = puppet();
  gait(p, "walk", { ...walk, footRoll: true });
  const s = newProject({ id: "scene", width: 128, height: 72, palette: {} });
  for (const flip of [false, true]) {
    const actor = { project: p.id, animation: "walk", x: 20, y: 3, groundY: 53, flip, plantFeet: false };
    animate(s, "sequence", { durations: p.animations.walk.durations, actors: [actor] }, true);
    const report = () => sceneAnalysis(new Renderer(() => p), s, "sequence")![0].feet;
    assert.ok(report().near.slip.length > 0);
    actor.plantFeet = true;
    for (const v of Object.values(report())) {
      assert.equal(v.contacts, 6);
      assert.deepEqual(v.slip, []);
      assert.deepEqual(v.lockMiss, []);
      assert.deepEqual(v.vertical, []);
    }
  }
});

test("Signed heel and toe keys survive frame zero, reject invalid curves and honor erased pivots", () => {
  const p = puppet();
  animate(p, "stance", {
    durations: [50, 50, 50, 50],
    ground: { y: 51, advanceX: 0 },
    keys: {
      ik: { near: [[0, 31, 45]] },
      locks: { near: [{ start: 3, end: 1, x: 32 }] },
      roll: { near: [0, 48, 20, -21] },
    },
  });
  const v = check(p, "stance").near;
  assert.deepEqual(v.contacts, [0, 1, 3]);
  assert.deepEqual(v.slip, []);
  const pose = joints(p, "stance", 1).limbs.get("near")!;
  const x = pose.end[0] + pose.foot!.pivotX;
  animate(p, "stance", { layerCels: { near: { 1: ["dot - " + x + " 51"] } } });
  assert.deepEqual(check(p, "stance").near.lockMiss, [1]);
  const angles = p.animations.stance.keys!.roll!.near;
  angles[2] = 80;
  assert.equal(projectSchema.safeParse(p).success, false);
  angles.pop();
  assert.throws(() => validate(p, () => p), /Roll/);
});

test("Defaults keep the original ankle model. Bare feet get a sole only on request", () => {
  const p = puppet();
  delete p.rig!.near.tip;
  gait(p, "flat", walk);
  gait(p, "disabled", { ...walk, footRoll: false });
  assert.deepEqual(p.animations.flat, p.animations.disabled);
  assert.equal(joints(p, "flat", 0).limbs.get("near")!.foot, undefined);
  assert.throws(() => gait(p, "jump", { ...walk, action: "jump", footRoll: true }), /walk or run/);
  gait(p, "roll", { ...walk, footRoll: true });
  assert.deepEqual(check(p, "roll").near.lockMiss, []);
});
