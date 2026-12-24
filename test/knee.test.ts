import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { animate, newProject, validate, projectSchema, type Project } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { joints, jointSequence } from "../src/limbs.js";
import { motion } from "../src/motion.js";
import { motionTool } from "../src/optimize-tool.js";
import { optimizeMotion } from "../src/optimize.js";
import { Store } from "../src/store.js";
import { sceneAnalysis } from "../src/scene.js";
import { capture, transfer } from "../src/library.js";
import { spatialReview } from "../src/spatial-review.js";
import { hasMotionAddon } from "../src/native-motion.js";

// Free-standing mechanical linkage, without a gait or a human-facing preset.
const reach = [16, 17, 18, 19, 20, 19, 18, 17, 16];
function linkage(driver: "targets" | "ik" | "ik3" = "targets", distances = reach) {
  const p = newProject({
    id: "fold",
    width: 48,
    height: 48,
    palette: { A: "121212", B: "884346", C: "ffcaa1", D: "fff1df" },
    layers: [
      { name: "hip", ops: ["box B 17 10 7 6"] },
      { name: "strut", ops: [] },
    ],
  });
  p.rig = {
    strut: {
      kind: "leg",
      root: [20, 14],
      upper: 10,
      lower: 10,
      width: 3,
      colors: "ABCD",
      parent: "hip",
      bend: "right",
      pole: [1, 0, 0],
    },
  };
  const target = distances.map((y) => [20, 14 + y]);
  animate(p, "unfold", {
    durations: distances.map(() => 80),
    ...(driver === "targets"
      ? { targets: { strut: target } }
      : {
          keys: {
            [driver]: { strut: target.map((row, i) => [i, ...row, ...(driver === "ik3" ? [0] : [])]) },
          },
        }),
  });
  validate(projectSchema.parse(p), () => p);
  return p;
}
const at = (p: Project, i: number) => joints(p, "unfold", i).limbs.get("strut")!;
const report = (p: Project) => motion(new Renderer(() => p), p, "unfold")!;
test("A pure depth jump is measured even on a stationary projected joint", () => {
  const p = linkage("ik3");
  p.rig!.strut.pole = [0, 0, 1];
  const states = jointSequence(p, "unfold");
  const events = spatialReview(p, states, p.animations.unfold.durations).jumps;
  const event = events.find((e) => e.frame === 4)!;
  assert.equal(event.knee?.anklePixels, 1);
  assert.ok(event.knee!.sidewaysPixels >= 3.1);
  assert.deepEqual(states[3].limbs.get("strut")!.joint, states[4].limbs.get("strut")!.joint);
});
test("A free knee on an artist's Bezier path can soften without rewriting a control point", () => {
  const p = linkage("ik");
  // The cubic rounds to y=34 at t=1/2 and y=33 on either side.
  animate(
    p,
    "unfold",
    {
      keys: {
        ik: {
          strut: [
            [0, 20, 30],
            [4, 20, 30],
          ],
        },
        curves: {
          ik: {
            strut: [
              {
                frame: 0,
                via: [
                  [20, 35],
                  [20, 35],
                ],
              },
            ],
          },
        },
      },
      durations: [80, 80, 80, 80, 80],
    },
    true,
  );
  validate(projectSchema.parse(p), () => p);
  const original = structuredClone(p.animations.unfold.keys);
  const result = optimizeMotion(new Renderer(() => p), p, "unfold", { maxCandidates: 30 });
  const soft = result.data.variants.findIndex((v) => v.kneeCorrection?.technique === "softIK");
  assert.ok(soft >= 0);
  const q = result.projects[soft];
  assert.deepEqual(q.animations.unfold.keys, original);
  for (let i = 0; i < 5; i++) assert.deepEqual(at(q, i).end, at(p, i).end);
  assert.equal(report(q).spatial?.kneePops, undefined);
});
test("Local softness survives pose capture and scales when transferred to shorter segments", () => {
  const src = linkage("ik"),
    dst = linkage("ik");
  animate(src, "unfold", {
    articulation: {
      strut: [
        { frame: 4, softness: 1 },
        { frame: 5, softness: 0 },
      ],
    },
  });
  capture(src, "unfold", 4, "reach");
  assert.equal(src.poses!.reach.articulation!.strut.softness, 1);
  dst.rig!.strut.upper = dst.rig!.strut.lower = 5;
  transfer(src, dst, { sourceAnimation: "unfold", animation: "short" });
  validate(projectSchema.parse(dst), () => dst);
  assert.equal(dst.animations.short.articulation!.strut[0].softness, 0.5);
  assert.equal(dst.animations.short.articulation!.strut[1].softness, 0);
  assert.equal(src.animations.unfold.articulation!.strut[0].softness, 1);
  animate(src, "unfold", { articulation: { strut: [{ frame: 4, softness: 21 }] } });
  assert.throws(() => validate(src, () => src), /Softness exceeds reach/);
});
test("An ankle step of one pixel at full reach exposes the three-pixel knee jump and both sides of the peak", () => {
  const p = linkage();
  // For two identical segments the perpendicular height is sqrt(100-(d/2)^2).
  assert.deepEqual(
    reach.map((_, i) => at(p, i).joint[0] - 20),
    [6, 5, 4, 3, 0, 3, 4, 5, 6],
  );
  const m = report(p);
  assert.deepEqual(m.limbs.strut.kneePops, [4, 5], "lateral extension");
  assert.deepEqual(m.limbs.strut.abrupt, []);
  const first = m.spatial!.kneePops!.worst[0];
  assert.equal(first.from, 3);
  assert.equal(first.frame, 4);
  assert.equal(first.pixels, 3);
  assert.equal(first.knee!.anklePixels, 1);
  assert.equal(first.knee!.sidewaysPixels, 3);
  assert.equal(first.knee!.softIK, 0);
  assert.equal(first.knee!.curveError, 1);
  assert.equal(first.knee!.at, 4);
  assert.deepEqual(m.optimization!.limbs, ["strut"]);
});
test("The ankle curve check uses frame durations across the seam and the scene's own sampling clock", () => {
  const p = linkage("targets", [20, 18, 17, 18, 19]);
  p.animations.unfold.durations = [120, 80, 80, 80, 40];
  const event = report(p).spatial!.kneePops!.worst.find((j) => j.frame === 0)!;
  assert.equal(event.from, 4);
  assert.equal(event.ms, 40);
  assert.equal(event.knee!.curveError, 1.25, "time-weighted ankle deviation");
  const scene = newProject({ id: "stage", width: 64, height: 64, palette: {} });
  animate(scene, "tilt", {
    durations: [120, 80, 80, 80, 40],
    actors: [{ project: p.id, animation: "unfold", x: 0, y: 0, path: [[3, 15, 0]], flip: true }],
  });
  const audit = sceneAnalysis(new Renderer(() => p), scene, "tilt")![0].spatial!;
  assert.deepEqual(audit.kneePops, report(p).spatial!.kneePops);
});
test("A rigid translation, a swinging straight leg, a hidden interval and a moving arm produce no knee warning", () => {
  const p = linkage();
  p.animations.unfold.tracks.hip = reach.map((_, i) => [i, 0]);
  p.animations.unfold.targets!.strut = reach.map((_, i) => [20 + i, 34]);
  assert.equal(report(p).spatial?.kneePops, undefined);
  animate(
    p,
    "unfold",
    {
      durations: [80, 80, 80],
      keys: {
        fk: {
          strut: [
            [0, -20, 0],
            [1, 0, 0],
            [2, 20, 0],
          ],
        },
      },
    },
    true,
  );
  assert.equal(report(p).spatial?.kneePops, undefined);
  const hidden = linkage();
  hidden.animations.unfold.tracks.hip = reach.map((_, i) => (i === 4 ? false : [0, 0]));
  assert.equal(report(hidden).spatial?.kneePops, undefined);
  const arm = linkage();
  arm.rig!.strut.kind = "arm";
  assert.equal(report(arm).spatial?.kneePops, undefined);
});
test("A keyed FK snap is visible to the reviewer but cannot be repaired with Soft IK", () => {
  const p = linkage();
  animate(
    p,
    "unfold",
    {
      keys: {
        fk: {
          strut: [
            [0, -18, 36],
            [1, -18, 36],
            [2, 0, 0],
            [3, -18, 36],
            [4, -18, 36],
          ],
        },
      },
      durations: [80, 80, 80, 80, 80],
    },
    true,
  );
  const original = jointSequence(p, "unfold");
  animate(p, "unfold", { articulation: { strut: [{ frame: 0, softness: 3 }] } });
  validate(projectSchema.parse(p), () => p);
  assert.deepEqual(jointSequence(p, "unfold"), original);
  assert.equal(report(p).spatial!.kneePops!.worst[0].knee!.softIK, "fk");
  const result = optimizeMotion(new Renderer(() => p), p, "unfold", { maxCandidates: 32 });
  assert.ok(result.data.variants.every((v) => !v.kneeCorrection));
});
test("A planted foot cannot be shortened by Soft IK or a proposed repair", () => {
  for (const driver of ["ik", "ik3"] as const) {
    const p = linkage(driver);
    animate(p, "unfold", {
      ground: { y: 35, advanceX: 0 },
      articulation: { strut: [{ frame: 4, softness: 1 }] },
    });
    assert.deepEqual(at(p, 4).end, [20, 34]);
    assert.equal(report(p).spatial!.kneePops!.worst[0].knee!.softIK, "pinned");
    animate(p, "unfold", { keys: { locks: { strut: [{ start: 4, end: 4, x: 20 }] } } });
    validate(p, () => p);
    const foot = at(p, 4);
    assert.deepEqual(foot.locked, foot.end);
    const result = optimizeMotion(new Renderer(() => p), p, "unfold", { maxCandidates: 30 });
    for (const q of result.projects) {
      assert.deepEqual(at(q, 4).end, [20, 34]);
      assert.deepEqual(at(q, 4).joint, foot.joint);
      assert.deepEqual(report(q).limbs.strut.contacts, [4]);
    }
  }
});
test("A local Soft IK candidate keeps the original ankle pixels, other clips and surrounding poses", (t) => {
  const root = mkdtempSync(join(tmpdir(), "knee-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(root);
  const p = linkage();
  p.animations.second = structuredClone(p.animations.unfold);
  store.create(p);
  const run = motionTool(store),
    args = { project: p.id, animation: "unfold" };
  const proposal = run({ ...args, maxCandidates: 60 }).data;
  assert.ok("variants" in proposal);
  assert.equal(proposal.original.kneePops, 2);
  assert.ok(proposal.variants.some((v) => v.kneeCorrection?.technique === "targetCurve"));
  assert.deepEqual(store.load(p.id).animations.unfold, p.animations.unfold);
  const soft = proposal.variants.find((v) => v.kneeCorrection?.technique === "softIK");
  assert.ok(soft);
  assert.deepEqual(soft.changedFrames, [4]);
  assert.equal(soft.metrics.kneePops, 0);
  const save = run({ ...args, apply: soft.id }).data;
  assert.ok("versions" in save && save.versions && !Array.isArray(save.versions));
  const after = new Store(root).load(p.id);
  assert.deepEqual(after.animations.second, p.animations.second);
  assert.deepEqual(after.rig, p.rig);
  assert.deepEqual(after.animations.unfold.targets, p.animations.unfold.targets);
  assert.deepEqual(after.animations.unfold.durations, p.animations.unfold.durations);
  for (let i = 0; i < reach.length; i++) {
    assert.deepEqual(at(after, i).end, [20, 14 + reach[i]], "preserve ankle " + i);
    if (i !== 4) assert.deepEqual(at(after, i).joint, at(p, i).joint);
  }
  assert.ok(Math.abs(at(after, 4).joint[0] - at(after, 3).joint[0]) <= 1);
  assert.equal(report(after).spatial?.kneePops, undefined);
  // An artist can still edit the shared rig after accepting a local repair.
  after.rig!.strut.softness = 4;
  assert.equal(at(after, 3).softness, 4);
  assert.equal(at(after, 4).softness, soft.kneeCorrection!.softness);
  assert.equal(at(after, 5).softness, 4);
  run({ ...args, restore: save.versions.original });
  assert.deepEqual(store.load(p.id).animations.unfold, p.animations.unfold);
});
test("Spatial and planar trials obey frame locks, the candidate budget and the chosen backend", () => {
  for (const driver of ["ik", "ik3"] as const) {
    const p = linkage(driver),
      r = new Renderer(() => p);
    const tried = optimizeMotion(r, p, "unfold", { maxCandidates: 32 });
    assert.ok(tried.data.tested <= 32);
    if (driver === "ik3" && hasMotionAddon() && process.env.PIXELART_MOTION !== "typescript")
      assert.equal(tried.data.backend, "rust");
    assert.ok(
      tried.data.variants.some((x) => x.kneeCorrection?.technique === "softIK" && !x.metrics.kneePops),
    );
    const locked = optimizeMotion(r, p, "unfold", { protectFrames: [4], maxCandidates: 20 });
    assert.ok(locked.data.variants.every((x) => !x.changedFrames.includes(4)));
    for (const q of locked.projects) assert.deepEqual(at(q, 4), at(p, 4));
    assert.ok(optimizeMotion(r, p, "unfold", { maxCandidates: 1 }).data.tested <= 1);
  }
});
