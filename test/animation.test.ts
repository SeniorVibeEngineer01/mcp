import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../src/store.js";
import { animate, newProject, setLayers } from "../src/model.js";
import { Raster, rgba } from "../src/pixels.js";
import { Renderer, analyze, pixels } from "../src/render.js";
import { compareClips } from "../src/compare.js";

test("linked sprites, poses, variable durations, overlay edits and persistent undo", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pixel-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  const a = newProject({ id: "sprite", width: 4, height: 3, palette: { r: "dd2233" } });
  setLayers(a, [{ name: "arm", ops: ["dot r 0 1"] }]);
  animate(a, "wave", {
    durations: [50, 150],
    tracks: {
      arm: [
        [0, 0],
        [1, 0],
      ],
    },
  });
  store.create(a);
  assert.throws(() => store.create(a), /exists/);
  assert.throws(() => store.change("sprite", (p) => p.layers[0].ops.push("dot Z 0 0")), /Unknown color/);
  assert.throws(() => store.load("../sprite"));
  assert.equal(store.load("sprite").layers[0].ops.length, 1);
  const scene = newProject({ id: "scene", width: 8, height: 4, palette: {} });
  animate(scene, "loop", {
    durations: [100, 100, 100],
    actors: [{ project: "sprite", animation: "wave", x: 0, y: 0, path: [[2, 2, 0]] }],
  });
  store.create(scene);
  const frames = new Renderer(store.load).all(scene, "loop");
  assert.deepEqual(
    frames.map((f) => f.data.findIndex(Boolean)),
    [8, 10, 10],
  );
  assert.deepEqual(analyze(frames).duplicates, [2]);
  assert.deepEqual(pixels(frames[0], [0, 1, 2, 1]).rows, ["A."]);
  store.change("sprite", (p) => animate(p, "wave", { cels: { "0": ["dot - 0 1"] } }));
  assert.deepEqual(analyze(new Renderer(store.load).all(scene, "loop")).empty, [0, 2]);
  const next = new Store(dir);
  const opening = next.load("sprite");
  assert.deepEqual(next.undo("sprite"), a);
  assert.deepEqual(next.sessionStart("sprite"), opening);
  assert.equal(next.atSessionStart(a), false);
  assert.equal(compareClips(next.load, scene, "loop", scene, "loop", next.sessionStart).changedFrames, 2);
  assert.throws(() => store.undo("sprite"), /earlier/);
  assert.throws(
    () =>
      store.change("scene", (p) =>
        animate(p, "nested", {
          durations: [100],
          actors: [{ project: "scene", animation: "loop", x: 0, y: 0 }],
        }),
      ),
    /separate/,
  );
});

test("the session reference survives history rotation, undo, and edits to retrieved copies", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pixel-reference-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  const p = store.create(newProject({ id: "actor", width: 4, height: 4, palette: { r: "dd2233" } }));
  for (let i = 0; i < 24; i++)
    store.change("actor", (q) => {
      q.palette.r = String(345600 + i);
    });
  assert.throws(() => store.previous("actor", 21));
  store.sessionStart("actor").palette.r = "ffffff";
  store.undo("actor");
  assert.deepEqual(store.sessionStart("actor"), p);
  assert.equal(store.atSessionStart(store.load("actor")), false);
});

test("per-frame layer edits respect occlusion and do not mutate reused artwork", () => {
  const p = newProject({
    id: "arm",
    width: 8,
    height: 8,
    palette: { A: "cc3344", B: "122333" },
    layers: [
      { name: "back", ops: ["dot A 1 1"] },
      { name: "front", ops: ["dot B 3 1"] },
    ],
  });
  animate(p, "lift", {
    durations: [100, 100, 100],
    tracks: { back: [[1, 0]] },
    layerCels: { back: { 0: ["line A 2 1 3 1"] } },
  });
  animate(p, "lift", { layerCels: { back: { 1: ["dot - 1 1"] } } });
  const [a, b, c] = new Renderer(() => p).all(p, "lift");
  assert.equal(a.get(3, 1), rgba("122333"));
  assert.equal(a.get(4, 1), rgba("cc3344"));
  assert.equal(b.get(2, 1), 0);
  assert.equal(c.get(2, 1), rgba("cc3344"));
  assert.equal(c.get(4, 1), 0);
});

test("motion-aware analysis distinguishes a small translation from a teleport", () => {
  const dot = (x: number) => {
    const f = new Raster(16, 16);
    f.set(x, 5, rgba("00ffff"));
    return f;
  };
  assert.deepEqual(analyze([dot(1), dot(3)]).jumps, []);
  assert.deepEqual(analyze([dot(1), dot(12)]).jumps, [0, 1]);
});

test("a blade rotated beyond the layer boundary can move back into the final frame", () => {
  const p = newProject({
    id: "knight",
    width: 8,
    height: 8,
    palette: { A: "abc123" },
    layers: [{ name: "blade", pivot: [6, 5], ops: ["line A 6 5 6 1"] }],
  });
  animate(p, "attack", {
    durations: [100, 100],
    tracks: {
      blade: [
        [-3, 0, 90],
        [0, 0, 90],
      ],
    },
  });
  const [inside, outside] = new Renderer(() => p).all(p, "attack");
  assert.equal(inside.clipped, 0);
  assert.equal(inside.data.filter(Boolean).length, 5);
  assert.equal(inside.get(7, 5), rgba("abc123"));
  assert.equal(outside.clipped, 3);
  assert.deepEqual(analyze([inside, outside]).clippedSources, ["knight/blade"]);
});
