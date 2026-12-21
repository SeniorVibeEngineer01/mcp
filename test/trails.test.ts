import test from "node:test";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { newProject, animate, validate } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { motionTrails } from "../src/trails.js";

function fixture() {
  const p = newProject({
    id: "actor",
    width: 30,
    height: 30,
    palette: { A: "ff7b00" },
    layers: [
      { name: "body", ops: ["box A 13 8 4 5"] },
      { name: "arm", ops: [] },
      { name: "leg", ops: [] },
    ],
  });
  const common = {
    parent: "body",
    root: [15, 10] as [number, number],
    width: 3,
    colors: "AAAA",
    bend: "right" as const,
  };
  p.rig = {
    arm: { ...common, kind: "arm", upper: 4, lower: 4 },
    leg: { ...common, kind: "leg", upper: 5, lower: 5 },
  };
  p.bones = { chest: { pivot: [15, 10], layers: ["body"] }, head: { pivot: [15, 8], parent: "chest" } };
  animate(p, "move", {
    durations: [100, 50, 100],
    keys: {
      bones: {
        chest: [
          [0, 0, 0, 0],
          [1, 3, 0, 90],
          [2, 3, 4, 0],
        ],
      },
      fk: { arm: [[0, 0, 0]] },
    },
  });
  validate(p, () => p);
  return p;
}

test("Motion trails separate world, rotating body and preceding joint coordinates with exact timing", () => {
  const p = fixture(),
    before = structuredClone(p);
  const r = new Renderer(() => p);
  const request = { limbs: ["arm"], bones: ["chest"] };
  const world = motionTrails(r, p, "move", request);
  const [hand, chest] = world.data.trails;
  assert.deepEqual(hand.xy, [
    [15, 18],
    [10, 10],
    [18, 22],
  ]);
  assert.deepEqual(chest.xy, [
    [15, 10],
    [18, 10],
    [18, 14],
  ]);
  assert.deepEqual(chest.fastest, { from: 1, pixelsPerSecond: 80 });
  assert.equal(chest.loopPixels, 5);
  const img = PNG.sync.read(world.images[0]);
  assert.ok(img.width === img.height && img.width > p.width);
  for (const t of world.data.trails)
    assert.ok(img.data.includes(Buffer.from(t.color.slice(1) + "ff", "hex")));
  const body = motionTrails(r, p, "move", { ...request, space: "torso", frame: 1 });
  assert.deepEqual(body.data.trails[0].xy, [
    [0, 8],
    [0, 8],
    [0, 8],
  ]);
  assert.deepEqual(body.data.trails[1].xy, [
    [0, 0],
    [0, 0],
    [0, 0],
  ]);
  const tracked = motionTrails(r, p, "move", { ...request, space: "torso", torso: "chest" });
  assert.deepEqual(tracked.data.trails, body.data.trails);
  const parent = motionTrails(r, p, "move", {
    ...request,
    space: "parent",
    points: ["root", "joint", "end"],
    bones: ["head"],
  });
  assert.deepEqual(parent.data.trails[0].xy, [
    [0, 0],
    [0, 0],
    [0, 0],
  ]);
  assert.deepEqual(parent.data.trails[1].xy, [
    [0, 4],
    [-4, 0],
    [0, 4],
  ]);
  assert.deepEqual(parent.data.trails[2].xy, [
    [0, 4],
    [-4, 0],
    [0, 4],
  ]);
  assert.deepEqual(parent.data.trails[3].xy, [
    [0, -2],
    [2, 0],
    [0, -2],
  ]);
  assert.deepEqual(p, before);
});

test("Scene trails sample actor offsets, reflection, path, source timing and real foot placement", () => {
  const p = fixture(),
    r = new Renderer(() => p);
  const scene = newProject({ id: "scene", width: 60, height: 40, palette: {} });
  const actor = {
    project: "actor",
    animation: "move",
    x: 5,
    y: 3,
    flip: true,
    offsetMs: 100,
    path: [[2, 11, 3] as [number, number, number]],
  };
  animate(scene, "fly", { durations: [100, 50, 100], actors: [actor] });
  const world = motionTrails(r, scene, "fly", { limbs: ["arm"] });
  assert.deepEqual(world.data.sourceFrames, [1, 2, 0]);
  assert.deepEqual(world.data.trails[0].xy, [
    [24, 13],
    [19, 25],
    [25, 21],
  ]);
  assert.deepEqual(motionTrails(r, scene, "fly", { limbs: ["arm"], space: "torso" }).data.trails[0].xy, [
    [0, 8],
    [0, 8],
    [0, 8],
  ]);
  animate(p, "stand", {
    durations: [50, 50, 50],
    ground: { y: 19, advanceX: 0 },
    targets: { leg: [[15, 18]] },
  });
  const moving = {
    project: "actor",
    animation: "stand",
    x: 0,
    y: 0,
    path: [[2, 4, 0] as [number, number, number]],
  };
  animate(scene, "walk", { durations: [50, 50, 50], actors: [moving, { ...moving, plantFeet: true }] });
  validate(scene, () => p);
  assert.throws(() => motionTrails(r, scene, "walk", { limbs: ["leg"] }), /actor/);
  assert.deepEqual(motionTrails(r, scene, "walk", { actor: 0, limbs: ["leg"] }).data.trails[0].xy, [
    [15, 18],
    [17, 18],
    [19, 18],
  ]);
  assert.deepEqual(motionTrails(r, scene, "walk", { actor: 1, limbs: ["leg"] }).data.trails[0].xy, [
    [17, 18],
    [17, 18],
    [17, 18],
  ]);
});

test("Hidden poses break a trajectory. Invalid path selectors fail explicitly", () => {
  const p = fixture(),
    r = new Renderer(() => p);
  animate(p, "hide", {
    durations: [50, 50, 50],
    tracks: { body: [[0, 0], false, [1, 0]] },
    targets: { arm: [[15, 18]] },
  });
  const path = motionTrails(r, p, "hide", { limbs: ["arm"] }).data.trails[0];
  assert.deepEqual(path.xy, [[15, 18], null, [15, 18]]);
  assert.equal(path.fastest, null);
  assert.equal(path.maxStep, null);
  const body = motionTrails(r, p, "hide", { limbs: ["arm"], space: "torso", frame: 1 }).data.trails[0];
  assert.deepEqual(body.xy, [[0, 3], null, [-1, 3]]);
  assert.throws(() => motionTrails(r, p, "move", {}), /1 to 8/);
  assert.throws(() => motionTrails(r, p, "move", { limbs: ["arm", "arm"] }), /Duplicate/);
  assert.throws(() => motionTrails(r, p, "move", { limbs: ["leg"] }), /No active/);
  assert.throws(() => motionTrails(r, p, "move", { limbs: ["unknown"] }), /Unknown/);
  assert.throws(() => motionTrails(r, p, "move", { limbs: ["arm"], frame: 3 }), /outside/);
  assert.throws(() => motionTrails(r, p, "move", { bones: ["chest"], actor: 0 }), /actor/);
  assert.throws(
    () => motionTrails(r, p, "move", { bones: ["chest"], space: "torso", torso: "invalid" }),
    /unknown torso/,
  );
});
