import assert from "node:assert/strict";
import test from "node:test";
import { PNG } from "pngjs";
import { animate, newProject, validate, projectSchema } from "../src/model.js";
import { capture } from "../src/library.js";
import { posePlan, poseSheet } from "../src/poseplan.js";
import { Renderer } from "../src/render.js";
import { joints } from "../src/limbs.js";
import { rgba } from "../src/pixels.js";

function fixture() {
  const p = newProject({
    id: "actor",
    width: 28,
    height: 26,
    palette: { A: "ff7b00", B: "fefbee" },
    layers: [
      { name: "body", ops: ["box A 10 4 6 8", "dot B 13 5"] },
      { name: "boot", ops: [] },
    ],
  });
  p.bones = { chest: { pivot: [12, 10], layers: ["body"] } };
  p.rig = {
    boot: {
      parent: "body",
      kind: "leg",
      upper: 7,
      lower: 7,
      root: [12, 10],
      width: 3,
      colors: "AAAA",
      bend: "right",
    },
  };
  animate(p, "source", {
    durations: [80, 80, 80, 80, 80],
    keys: {
      bones: {
        chest: [
          [0, 0, 0],
          [1, 4, 0],
          [2, 0, 4],
          [3, -4, 0],
          [4, 5, 0],
        ],
      },
      ik: { boot: [[0, 12, 20]] },
    },
  });
  for (const [frame, name] of ["start", "front", "down", "back", "pass"].entries())
    capture(p, "source", frame, name);
  return p;
}
const main = ["start", "front", "down", "back"].map((pose, i) => ({ frame: 4 * i, pose }));
test("Blocked silhouettes, breakdowns, duration-weighted tweens and later redraws survive reload", () => {
  const p = fixture();
  const original = structuredClone(p);
  posePlan(p, "loop", {
    stage: "block",
    main: [...main].reverse(),
    durations: [20, 80, ...Array(14).fill(60)],
    ground: { y: 21, advanceX: 0 },
    locks: { boot: [{ start: 0, end: 15, x: 12 }] },
  });
  assert.deepEqual(p.poses, original.poses);
  assert.deepEqual(p.animations.source, original.animations.source);
  validate(p, () => p);
  const chest = (i: number) => joints(p, "loop", i).bones.get("chest")!.origin;
  assert.deepEqual(chest(3), chest(0));
  assert.deepEqual(chest(4), [16, 10]);
  const sheet = () => poseSheet(new Renderer(() => p), p, "loop");
  const block = sheet();
  assert.equal(block.images.length, 1);
  assert.deepEqual(block.data.main, main);
  assert.deepEqual(block.data.sheets[0].frames, [0, 4, 8, 12]);
  const img = PNG.sync.read(block.images[0]);
  const colors = new Set(new Uint32Array(img.data.buffer, img.data.byteOffset, img.data.byteLength / 4));
  assert.equal(colors.size, 2);
  assert.ok(!colors.has(rgba(p.palette.A)));
  // Changing the library later must never alter poses already placed.
  capture(p, "source", 2, "start", true);
  const library = structuredClone(p.poses);
  posePlan(p, "loop", { stage: "breakdown", breakdowns: [{ frame: 2, pose: "pass" }] });
  assert.deepEqual(chest(0), [12, 10]);
  assert.deepEqual(chest(1), [12, 10]);
  assert.deepEqual(chest(2), [17, 10]);
  assert.deepEqual(sheet().data.sheets[0].frames, [0, 2, 4, 8, 12]);
  posePlan(p, "loop", { stage: "tween" });
  assert.deepEqual(chest(1), [13, 10]);
  assert.deepEqual(chest(14), [10, 10]);
  assert.deepEqual(p.animations.loop.keys!.locks, { boot: [{ start: 0, end: 15, x: 12 }] });
  assert.deepEqual(p.poses, library);
  assert.equal(sheet().images.length, 2);
  animate(p, "loop", { layerCels: { body: { 4: ["dot B 11 8"] } } });
  assert.equal(new Renderer(() => p).frame(p, "loop", 4).get(15, 8), rgba(p.palette.B));
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(p)));
  validate(saved, () => saved);
  assert.deepEqual(saved.animations.loop.posePlan, p.animations.loop.posePlan);
  posePlan(saved, "loop", { stage: "preview" });
  assert.deepEqual(poseSheet(new Renderer(() => saved), saved, "loop").images, sheet().images);
  posePlan(saved, "loop", { stage: "breakdown", breakdowns: [{ frame: 2, pose: "back" }] });
  assert.deepEqual(saved.animations.loop.posePlan!.breakdowns, [{ frame: 2, pose: "back" }]);
  assert.deepEqual(joints(saved, "loop", 2).bones.get("chest")!.origin, [8, 10]);
  assert.equal(new Renderer(() => saved).frame(saved, "loop", 4).get(15, 8), rgba(saved.palette.B));
});
test("A plan rejects incompatible stages, collisions and out of range marks without replacing good keys", () => {
  const p = fixture();
  assert.throws(() => posePlan(p, "source", { stage: "tween" }), /block/);
  assert.throws(() => posePlan(p, "source", { stage: "block", main, frames: 16 }), /exists/);
  assert.throws(() => posePlan(p, "loop", { stage: "block", main, frames: 12 }), /outside/);
  assert.throws(
    () => posePlan(p, "loop", { stage: "block", main: [main[0], main[0]], frames: 16 }),
    /Duplicate/,
  );
  posePlan(p, "loop", { stage: "block", main, frames: 16, ms: 50 });
  const before = structuredClone(p);
  assert.throws(() => posePlan(p, "loop", { stage: "breakdown", breakdowns: [main[1]] }), /Duplicate/);
  assert.throws(
    () => posePlan(p, "loop", { stage: "breakdown", breakdowns: [{ frame: 6, pose: "missing" }] }),
    /Unknown/,
  );
  assert.throws(() => posePlan(p, "loop", { stage: "tween", frames: 17 }), /timing/);
  assert.throws(() => posePlan(p, "loop", { stage: "preview", ground: { y: 21 } }), /cannot/);
  assert.deepEqual(p, before);
  p.animations.loop.posePlan!.breakdowns.push(main[1]);
  assert.throws(() => validate(p, () => p));
});
test("Roll angles stay stepped in the pose sheet and follow the same interpolation as the final motion", () => {
  const p = fixture();
  animate(p, "source", { keys: { roll: { boot: [-20, 20, -30, 10, 5] } } });
  for (const [frame, name] of ["start", "front", "down", "back", "pass"].entries())
    capture(p, "source", frame, name, true);
  posePlan(p, "loop", { stage: "block", frames: 16, main });
  const angles = () => p.animations.loop.keys!.roll!.boot;
  assert.deepEqual(angles().slice(0, 5), [-20, -20, -20, -20, 20]);
  posePlan(p, "loop", { stage: "breakdown", breakdowns: [{ frame: 2, pose: "pass" }] });
  assert.deepEqual(angles().slice(0, 5), [-20, -20, 5, 5, 20]);
  posePlan(p, "loop", { stage: "tween" });
  validate(p, () => p);
  assert.deepEqual(angles().slice(0, 5), [-20, -7, 5, 13, 20]);
  assert.equal(angles()[14], -5);
});
test("Revising a breakdown holds the new pose and restores channel easings when tweened again", () => {
  const p = fixture();
  posePlan(p, "loop", { stage: "block", main, frames: 16 });
  posePlan(p, "loop", { stage: "tween" });
  animate(p, "loop", {
    keys: { curves: { bones: { chest: [{ ease: "linear" }, { frame: 4, ease: "step" }] } } },
  });
  const x = (frame: number) => joints(p, "loop", frame).bones.get("chest")!.origin[0];
  assert.equal(x(1), 13);
  posePlan(p, "loop", { stage: "breakdown", breakdowns: [{ frame: 2, pose: "back" }] });
  assert.equal(x(1), 12);
  assert.equal(x(3), 8);
  posePlan(p, "loop", { stage: "tween", interpolation: "smooth" });
  assert.equal(x(3), 12);
  assert.equal(x(5), 16);
});
test("Many breakdowns leave a dedicated sheet containing all main poses", () => {
  const p = fixture();
  posePlan(p, "loop", { stage: "block", main, frames: 32 });
  posePlan(p, "loop", {
    stage: "breakdown",
    breakdowns: Array.from({ length: 18 }, (_, i) => ({ frame: i + 13, pose: "pass" })),
  });
  const { data, images } = poseSheet(new Renderer(() => p), p, "loop");
  assert.deepEqual(data.sheets[0].frames, [0, 4, 8, 12]);
  assert.deepEqual(
    data.sheets.map((s) => s.frames.length),
    [4, 16, 2],
  );
  assert.equal(images.length, 3);
});
