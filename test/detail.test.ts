import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { checkDetails, pixelSummary } from "../src/details.js";
import { PNG } from "pngjs";

const palette = { A: "202831", V: "fff0c1" };
const eye = { name: "eye", layer: "head", at: [3, 3] as [number, number] };

function head() {
  return newProject({
    id: "sprite",
    width: 10,
    height: 9,
    palette,
    layers: [
      { name: "head", ops: ["box A 1 1 6 6", "dot V 3 3"] },
      { name: "arm", ops: ["dot V 3 3"] },
    ],
  });
}

test("A source mark covered by identical paint belongs to the top layer; crops span the entire gap", () => {
  const p = head(),
    r = new Renderer(() => p);
  animate(p, "swim", { durations: [50, 80, 40, 90], tracks: { arm: [false, [0, 0], [0, 0], false] } });
  const before = structuredClone(p);
  const result = checkDetails(r, p, "swim", { limit: 1 });
  assert.deepEqual(result.data.details[0].at, eye.at);
  assert.deepEqual(result.data.details[0].counts, { visible: 2, occluded: 2 });
  assert.deepEqual(result.data.details[0].spans, [{ state: "occluded", start: 1, end: 2, by: "arm" }]);
  assert.deepEqual(result.data.crops, [{ row: 0, frames: [0, 1, 3] }]);
  const img = PNG.sync.read(result.images[0]);
  assert(img.width < 512 && img.height < 128);
  assert.deepEqual(p, before);
  const named = checkDetails(r, p, "swim", { details: [{ ...eye, ignore: [1, 2] }], crops: false });
  assert.deepEqual(named.data.details[0].counts, { visible: 2, ignored: 2 });
  assert.equal(named.images.length, 0);
  assert(!named.data.findings.some((f) => f.kind === "occluded"));
});

test("Skipped source pixels on nearest rotation are distinct from clipping and survive stable projection", () => {
  const p = newProject({
    id: "buckle",
    width: 64,
    height: 64,
    palette,
    layers: [{ name: "bag", pivot: [37, 35], ops: ["box A 25 30 7 7", "dot V 28 33"], protect: [[28, 33]] }],
  });
  animate(p, "turn", {
    durations: [40, 40, 40, 40],
    tracks: {
      bag: [
        [0, 1, 9],
        [0, 2, 10],
        [0, 2, 11],
        [-45, 0, 10],
      ],
    },
  });
  const r = new Renderer(() => p);
  const checks = checkDetails(r, p, "turn");
  assert.equal(checks.data.details[0].source, "protect");
  assert.deepEqual(checks.data.details[0].counts, { visible: 2, lost: 1, clipped: 1 });
  assert.equal(pixelSummary(r, p, "turn", r.all(p, "turn")).protected?.interruptions, 2);
  p.layers[0].rotation = "stable";
  const stable = checkDetails(new Renderer(() => p), p, "turn");
  assert.deepEqual(stable.data.details[0].counts, { visible: 3, clipped: 1 });
});

test("Hidden layers, missing source ink, erasure, effects and top-level cels have separate states", () => {
  const p = head(),
    r = new Renderer(() => p);
  animate(p, "swim", {
    durations: [50, 50, 50, 50, 50],
    tracks: { head: [false, [0, 0], [0, 0], [0, 0], [0, 0]], arm: [false] },
    layerCels: { head: { 1: ["dot - 3 3"] } },
    cels: { 2: ["dot - 3 3"], 3: ["dot V 3 3"] },
    effects: [{ kind: "impact", id: "hit", start: 4, at: [3, 3] }],
  });
  const result = checkDetails(r, p, "swim", { details: [eye] });
  const { counts, spans } = result.data.details[0];
  assert.deepEqual(counts, { hidden: 1, missing: 1, erased: 1, occluded: 2 });
  assert.equal(spans[3].by, "@overlay");
  assert.equal(spans[4].by, "@effect");
});

test("Mirrored scene actors use sampled poses and report the precise covering actor and source layer", () => {
  const p = head(),
    stage = newProject({ id: "stage", width: 24, height: 16, palette });
  animate(p, "wave", { durations: [60, 60], tracks: { arm: [false, [0, 0]] } });
  animate(stage, "test", {
    durations: [60, 60, 60, 60],
    actors: [
      { project: p.id, animation: "wave", offsetMs: 60, flip: true, x: 1, y: 2, path: [[3, 4, 2]] },
      {
        project: p.id,
        animation: "wave",
        x: 15,
        y: 2,
        path: [
          [2, 15, 2],
          [3, 7, 2],
        ],
      },
    ],
  });
  const r = new Renderer(() => p);
  const result = checkDetails(r, stage, "test", { details: [{ ...eye, actor: 0 }] });
  const { spans } = result.data.details[0];
  assert.deepEqual(
    spans.map((s) => s.by),
    ["arm", "arm", "actor1/sprite/arm"],
  );
  const overlap = result.data.findings.find((f) => f.kind === "occluded" && f.by === "actor1/sprite/arm");
  assert.deepEqual(overlap?.at, [10, 5]);
});

test("Reject invalid detail coordinates, targets and windows before rendering", () => {
  const p = head(),
    r = new Renderer(() => p);
  for (const details of [
    [eye, eye],
    [{ ...eye, actor: 0 }],
    [{ ...eye, ignore: [1] }],
    [{ ...eye, layer: "missing" }],
  ]) {
    assert.throws(() => checkDetails(r, p, "base", { details }));
  }
  assert.throws(() => checkDetails(r, p, "base", { details: [{ ...eye, at: [10, 4] }] }));
  assert.throws(() => checkDetails(r, p, "base", { limit: 13 }));
  assert.equal(checkDetails(r, p, "base", { auto: false }).data.details.length, 0);
});
