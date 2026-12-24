import test from "node:test";
import assert from "node:assert/strict";
import { inspectBatch } from "../src/batch.js";
import { animate, newProject, validate, type Project } from "../src/model.js";
import { Renderer } from "../src/render.js";

class CountingRenderer extends Renderer {
  rendered: number[] = [];
  override frame(...args: Parameters<Renderer["frame"]>) {
    this.rendered.push(args[2] ?? 0);
    return super.frame(...args);
  }
}

test("A single full-canvas batch follows both regatta sails over all 30 frames in one render pass", () => {
  const p = newProject({
    id: "race",
    width: 96,
    height: 48,
    palette: { R: "ff4040", B: "4090ff" },
    layers: [
      { name: "red", ops: ["box R 16 8 4 3"] },
      { name: "blue", ops: ["box B 74 28 4 3"] },
    ],
  });
  const travel = (step: number) => Array.from({ length: 30 }, (_, i) => [i * step, 0]);
  animate(p, "sail", { durations: Array(30).fill(100), tracks: { red: travel(2), blue: travel(-2) } });
  const before = structuredClone(p);
  const r = new CountingRenderer(() => p);
  const report = inspectBatch(r, p, "sail", { colors: ["#FF4040", "B"] });
  assert.equal(report.totalMs, 3000);
  assert.equal(report.summaryOnly, false);
  assert.deepEqual(
    r.rendered,
    Array.from({ length: 30 }, (_, i) => i),
  );
  for (let i = 0; i < 30; i++) {
    assert.equal(report.atMs[i], 100 * i);
    assert.deepEqual(
      report.colors[0].samples![i],
      [12, 17.5 + 2 * i, 9, 16 + 2 * i, 8, 4, 3],
      "red sail centroid at " + i,
    );
    assert.deepEqual(report.colors[1].samples![i], [12, 75.5 - 2 * i, 29, 74 - 2 * i, 28, 4, 3]);
  }
  assert.deepEqual(report.colors[0].stepX, [2, 2]);
  assert.deepEqual(report.colors[1].stepX, [-2, -2]);
  assert.deepEqual(report.colors[1].pixelRange, [12, 12]);
  assert.deepEqual(report.colors[0].bounds, [16, 8, 62, 3]);
  assert.deepEqual(p, before);
});

test("Regions measure absolute pixel centers and distinguish transparent from black, occluded and hidden", () => {
  const p = newProject({
    id: "ink",
    width: 5,
    height: 4,
    palette: { K: "000000" },
    layers: [
      { name: "eye", ops: ["dot K 0 1 1 1 1 2"] },
      { name: "mask", ops: ["dot K 2 1"] },
    ],
  });
  animate(p, "blink", { durations: [30, 110, 50, 160], tracks: { eye: [[0, 0], [2, 0], [6, 0], false] } });
  const r = new CountingRenderer(() => p);
  const details = [{ name: "iris", layer: "eye", at: [0, 1] as [number, number] }];
  const result = inspectBatch(r, p, "blink", {
    details,
    colors: ["#000000"],
    regions: [
      [2, 1, 3, 2],
      [0, 0, 2, 2],
    ],
  });
  assert.deepEqual(r.rendered, [0, 1, 2, 3]);
  assert.deepEqual(result.details[0].samples, [
    [0, 1, "visible"],
    [2, 1, "occluded", "mask"],
    [6, 1, "clipped"],
    [null, null, "hidden"],
  ]);
  assert.deepEqual(result.colors[0].samples![1], [3, 2.667, 1.333, 2, 1, 2, 2]);
  assert.deepEqual(result.colors[1].samples, [[2, 0.5, 1, 0, 1, 2, 1], null, null, null]);
  assert.equal(result.colors[1].firstAbsent, 1);
  assert.deepEqual(result.colors[1].pixelRange, [0, 2]);
  assert.equal(result.colors[1].stepX, null);
  r.rendered = [];
  const selected = inspectBatch(r, p, "blink", { layer: "eye", start: 1, end: 3, step: 2 });
  assert.deepEqual(selected.frames, [1, 3]);
  assert.deepEqual(selected.atMs, [30, 190]);
  assert.deepEqual(selected.durations, [110, 160]);
  assert.deepEqual(selected.colors[0].samples, [[3, 2.667, 1.333, 2, 1, 2, 2], null]);
  assert.deepEqual(r.rendered, [1, 3]);
});

test("Joint centers follow actor mirroring and camera parallax and detect a foreground obstruction", () => {
  const sprite = newProject({
    id: "pilot",
    width: 10,
    height: 8,
    palette: { K: "000000", R: "ff0000", G: "00ff00", W: "ffffff" },
    layers: [
      { name: "body", ops: ["dot K 2 3"] },
      { name: "arm", ops: [] },
    ],
  });
  sprite.rig = {
    arm: {
      kind: "arm",
      parent: "body",
      root: [2, 3],
      upper: 2,
      lower: 2,
      width: 2,
      bend: "right",
      colors: "KRGW",
    },
  };
  const durations = [40, 110, 50];
  animate(sprite, "reach", {
    durations,
    targets: { arm: [[6, 3]] },
    tracks: { body: [[0, 0], [0, 0], false] },
  });
  const block = newProject({
    id: "block",
    width: 1,
    height: 1,
    palette: { K: "000000" },
    layers: [{ name: "box", ops: ["dot K 0 0"] }],
  });
  const scene = newProject({ id: "dock", width: 30, height: 16, palette: {} });
  animate(scene, "duet", {
    durations,
    actors: [
      { project: "pilot", animation: "reach", x: 3, y: 1, flip: true },
      { project: "block", animation: "base", x: 7, y: 4, path: [[1, 30, 4]] },
    ],
    camera: { keys: [{ frame: 0, x: 2, y: 0, zoom: 2 }], actors: { "0": 0.5 } },
  });
  const load = (id: string) => (id === "pilot" ? sprite : block);
  validate(sprite, load);
  validate(scene, load);
  const result = inspectBatch(new Renderer(load), scene, "duet", {
    actors: [0, 1],
    details: [{ actor: 0, layer: "arm", at: [6, 3], name: "hand" }],
    joints: [
      { actor: 0, limb: "arm" },
      { actor: 0, limb: "arm", point: "joint" },
    ],
  });
  // Local x=6 mirrors to 3, world x=6, the camera pans by 2*0.5, zoom 2.
  assert.deepEqual(result.joints[0].samples, [
    [10, 8, "occluded"],
    [10, 8, "visible"],
    [null, null, "hidden"],
  ]);
  assert.deepEqual(result.joints[1].samples, [
    [14, 8, "visible"],
    [14, 8, "visible"],
    [null, null, "hidden"],
  ]);
  assert.equal(result.details[0].samples![0][2], "occluded");
  assert.deepEqual(result.details[0].samples![1], [10, 8, "visible"]);
  assert.deepEqual(result.actors[0].samples![0].slice(0, 2), [4, 2]);
  assert.equal(result.actors[0].samples![1][2] - result.actors[0].samples![0][2], 4);
  assert.deepEqual(result.actors[1].samples, [
    [10, 8, 4, 0, 7, 4],
    [56, 8, 0, 0, 30, 4],
    [56, 8, 0, 0, 30, 4],
  ]);
});

test("Batch actor samples report the actual physics stop at a wall, not the unconstrained path", () => {
  const tile = newProject({
    id: "dot",
    width: 1,
    height: 1,
    palette: { A: "ffffff" },
    layers: [{ name: "dot", ops: ["dot A 0 0"] }],
  });
  const p = newProject({ id: "slide", width: 20, height: 4, palette: {} });
  animate(p, "contact", {
    durations: [100, 200, 100, 100],
    actors: [
      { project: "dot", animation: "base", x: 10, y: 2, body: { velocity: [10, 0] } },
      { project: "dot", animation: "base", x: 13, y: 2, body: { type: "static" } },
    ],
  });
  validate(p, () => tile);
  const result = inspectBatch(new Renderer(() => tile), p, "contact", { actors: [0] });
  assert.deepEqual(
    result.actors[0].samples!.map((a) => a[0]),
    [10, 11, 12, 12],
  );
});

test("Batch responses bound long outputs and reject ambiguous or invalid requests before rendering", () => {
  const p: Project = newProject({
    id: "dense",
    width: 16,
    height: 2,
    palette: { K: "000000" },
    layers: [{ name: "a", ops: ["box K 0 0 16 2"] }],
  });
  animate(p, "long", { durations: Array(180).fill(100) });
  const r = new CountingRenderer(() => p);
  const query = (args: Parameters<typeof inspectBatch>[3]) => inspectBatch(r, p, "long", args);
  assert.throws(() => query({ colors: ["K", "000000"] }), /Duplicate/);
  assert.throws(() => query({ colors: ["Z"] }), /palette/);
  assert.throws(() => query({ start: 10, end: 2 }), /start/);
  assert.throws(() => query({ step: 0 }));
  assert.throws(() => query({ regions: [[14, 0, 3, 1]] }), /Region/);
  assert.throws(() => query({ actors: [1] }), /actor/);
  assert.throws(() => query({ joints: [{ limb: "arm" }] }), /limb/);
  assert.throws(() => query({ layer: "a", details: [{ name: "test", layer: "a", at: [0, 0] }] }), /layer/);
  assert.deepEqual(r.rendered, []);
  const colors = Array.from({ length: 16 }, (_, i) => i.toString(16).padStart(6, "0"));
  assert.throws(
    () =>
      query({
        colors,
        regions: [
          [0, 0, 1, 1],
          [1, 0, 1, 1],
          [2, 0, 1, 1],
        ],
      }),
    /32/,
  );
  const long = query({
    colors,
    regions: [
      [0, 0, 16, 2],
      [1, 0, 15, 2],
    ],
  });
  assert.equal(long.summaryOnly, true);
  assert.match(long.note!, /omitted/);
  assert.equal(r.rendered.length, 180);
  assert.equal(long.colors[0].samples, undefined);
  assert.deepEqual(long.colors[0].pixelRange, [32, 32]);
  assert.equal(long.colors[1].absent, 180);
  assert.equal(long.colors[1].first, null);
  assert.equal(long.colors[1].bounds, null);
  assert.ok(JSON.stringify(long).length < 24000);
  const summary = query({ summaryOnly: true });
  assert.equal(summary.note, undefined);
  assert.equal(summary.colors[0].samples, undefined);
  assert.deepEqual(summary.colors[0].last, [179, 7.5, 0.5]);
});
