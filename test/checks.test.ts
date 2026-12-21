import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, validate, type Project } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { motion } from "../src/motion.js";
import { detailFrames, inspectClip, reviewFrames } from "../src/review.js";
import { proofImage } from "../src/readability.js";
import { distance } from "../src/timing.js";
import { spikes, limbSpikes } from "../src/checks.js";
import { type JointPose } from "../src/limbs.js";

function fixture() {
  const p = newProject({
    id: "fig",
    width: 24,
    height: 24,
    palette: { A: "444444", B: "ff7700" },
    layers: [
      { name: "body", ops: ["box A 9 2 5 10"] },
      { name: "boot", ops: [] },
      { name: "mask", ops: [] },
    ],
  });
  p.rig = {
    boot: {
      parent: "body",
      root: [11, 11],
      kind: "leg",
      upper: 5,
      lower: 5,
      width: 3,
      bend: "right",
      colors: "AAAA",
      tip: "A",
    },
  };
  animate(p, "walk", {
    durations: Array(58).fill(60),
    targets: { boot: [[11, 20]] },
    ground: { y: 21 },
    layerCels: { mask: { 3: ["dot A 11 20"], 45: ["dot A 11 20"] } },
  });
  return p;
}
test("Review includes sparse occlusions, neighbors and the loop. Missing speed differs from zero", () => {
  const p = fixture(),
    r = new Renderer(() => p),
    report = () => inspectClip(r, p, "walk").data!;
  const data = report(),
    selection = reviewFrames(data);
  assert.equal(selection.frames.length, 16);
  const details = detailFrames(p, "walk", selection.focus);
  assert.deepEqual(
    details.map((d) => d.frames),
    [
      [2, 3, 4],
      [44, 45, 46],
    ],
  );
  assert.ok(details.every((d) => d.region[2] <= p.width));
  assert.equal(inspectClip(r, p, "base").data!.articulation.status, "unknown");
  for (const i of [0, 2, 3, 4, 44, 45, 46, 57]) assert.ok(selection.frames.includes(i));
  assert.equal(data.motion!.checks.boot.slip.total, 58);
  assert.equal(data.motion!.checks.boot.slip.status, "unknown");
  p.animations.walk.ground!.advanceX = 0;
  const known = report().motion!.checks.boot;
  assert.equal(known.slip.status, "ok");
  assert.equal(known.slip.checked, 58);
  assert.equal(known.grip.status, "n/a");
  delete p.animations.walk.ground;
  assert.equal(report().motion!.checks.boot.contacts.status, "unknown");
});
test("Per-step ground handles negative travel, locks and the last-to-first pair", () => {
  const p = fixture(),
    r = new Renderer(() => p);
  const ground = { y: 21, stepsX: [1, 2, -1, -2] };
  assert.equal(distance(ground, 3, 6, 4), 1);
  animate(p, "loop", {
    durations: [40, 70, 100, 50],
    ground,
    keys: { locks: { boot: [{ start: 3, end: 2, x: 10 }] }, ik: { boot: [[0, 9, 20]] } },
  });
  validate(p, () => p);
  const m = motion(r, p, "loop")!;
  assert.equal(m.checks.boot.slip.checked, 4);
  assert.deepEqual(m.limbs.boot.slip, []);
  ground.stepsX.pop();
  assert.throws(() => validate(p, () => p), /stepsX/);
});
test("Isolated, time-normalized reversals include wrap and exclude held turns and pure translation", () => {
  assert.deepEqual(spikes([0, 5, 50, 5, 0], [80, 80, 80, 80, 80]), [2]);
  assert.deepEqual(spikes([0, 5, 50, 5, 0], [100, 500, 500, 100, 100]), []);
  assert.deepEqual(spikes([0, 5, 50, 50, 5, 0], Array(6).fill(80)), []);
  assert.deepEqual(spikes([45, 0, 0, 0], [60, 60, 60, 60]), [0]);
  assert.deepEqual(spikes([179, -179, 179, 179], [60, 60, 60, 60]), []);
  const path: JointPose[] = [0, 5, 9, 7].map((x) => ({
    root: [x, 0],
    joint: [x, 5],
    end: [x, 10],
    angle: 0,
    miss: 0,
  }));
  assert.deepEqual(limbSpikes(path, [40, 40, 40, 40]), { upper: [], lower: [] });
  path[2].end = [12, 9];
  assert.deepEqual(limbSpikes(path, [40, 40, 40, 40]).lower, [2]);
});
test("Readability checks silhouettes on the final background, actor occlusion, overlays and reflection", () => {
  const p = fixture(),
    scene = newProject({
      id: "set",
      width: 48,
      height: 28,
      palette: p.palette,
      layers: [{ name: "bg", ops: ["box A 0 0 48 28"] }],
    });
  const actor = { project: p.id, animation: "walk", x: 1, y: 2, flip: true, focus: ["boot"] };
  animate(scene, "loop", {
    durations: [60, 60, 60],
    actors: [
      actor,
      {
        ...actor,
        x: 24,
        path: [
          [1, 1, 2],
          [2, 24, 2],
        ],
      },
    ],
    cels: { 2: ["box B 1 2 22 23"] },
  });
  const r = new Renderer(() => p),
    read = (s: Project) => inspectClip(r, s, "loop").data!.readability![0];
  const a = read(scene);
  assert.deepEqual(a.lowContrast, [0]);
  assert.deepEqual(a.occluded, [1, 2]);
  assert.deepEqual(a.layers.boot.occluded, [1, 2]);
  const mask = proofImage(r, scene, "loop", 0, "silhouette");
  assert.notEqual(mask.get(0, 0), mask.get(13, 22));
  const gray = proofImage(r, scene, "loop", 2, "gray").get(4, 4);
  assert.equal(gray & 255, (gray >>> 8) & 255);
  assert.notEqual(gray, r.frame(scene, "loop", 2).get(4, 4));
  actor.focus = ["missing"];
  assert.throws(() => validate(scene, () => p), /focus/);
});
