import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { camera, cameraFrame } from "../src/camera.js";
import { trackDetails } from "../src/detail-track.js";
import { exportClip } from "../src/export.js";
import { animate, newProject, validate, type Project } from "../src/model.js";
import { motion } from "../src/motion.js";
import { Raster, rgba } from "../src/pixels.js";
import { Renderer } from "../src/render.js";
import { Store } from "../src/store.js";

const palette = { R: "ff0000", G: "00ff00", B: "0000ff", W: "ffffff" };
const mark = () =>
  newProject({ id: "mark", width: 2, height: 1, palette, layers: [{ name: "ink", ops: ["grid 0 0 RG"] }] });
const pixels = (s: string) =>
  Buffer.from(
    s
      .replaceAll("/", "")
      .split("")
      .map((k) => (k === "." ? "00000000" : palette[k as keyof typeof palette] + "ff"))
      .join(""),
    "hex",
  );
const offset = { frame: 0, x: 0, y: 0 };

test("Camera keys interpolate on the clip clock, hold the endpoints and snap zoom", () => {
  const p = mark();
  animate(p, "pan", {
    durations: [100, 300, 50, 100, 100],
    camera: { keys: [offset, { frame: 2, x: 8, y: -4, zoom: 3 }, { frame: 3, x: 7, y: -4 }] },
  });
  const a = p.animations.pan;
  assert.deepEqual(cameraFrame(a, 1), { x: 2, y: -1, zoom: 2 }, "quarter of the elapsed camera time");
  assert.deepEqual(cameraFrame(a, 4), { x: 7, y: -4, zoom: 3 });
  a.camera!.interpolation = "smooth";
  assert.deepEqual(cameraFrame(a, 1), { x: 1.25, y: -0.625, zoom: 1 });
  a.camera!.interpolation = "step";
  assert.deepEqual(cameraFrame(a, 1), { x: 0, y: 0, zoom: 1 });
  assert.deepEqual(cameraFrame(a, 2), { x: 8, y: -4, zoom: 3 });
  animate(p, "pan", { tracks: { ink: [[0, 0]] } });
  assert.deepEqual(p.animations.pan.camera, a.camera);
  animate(p, "pan", { durations: [100] }, true);
  assert.equal(p.animations.pan.camera, undefined);
});

test("Layers tile, actors enter the viewport from outside the stage and independent parallax survives export", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pixel-view-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir),
    flag = mark();
  animate(flag, "fly", { durations: [100], camera: { keys: [{ ...offset, x: 1 }] } });
  store.create(flag);
  const scene = newProject({
    id: "harbor",
    width: 8,
    height: 3,
    palette,
    layers: [
      { name: "hills", ops: ["grid 0 0 R.....G."] },
      { name: "tower", ops: ["dot B 7 1"] },
    ],
  });
  animate(scene, "pan", {
    durations: [100, 100, 100],
    actors: [
      { project: "mark", animation: "fly", x: 8, y: 1, flip: true },
      { project: "mark", animation: "fly", x: 5, y: 2 },
    ],
    camera: {
      keys: [offset, { frame: 2, x: 4, y: 0 }],
      layers: { hills: 0.25 },
      actors: { "1": 0.5 },
      tile: { hills: "x" },
    },
  });
  store.create(scene);
  const r = new Renderer(store.load);
  const p = store.load("harbor");
  const out = exportClip(store, p, "pan", r);
  // One-pixel displacement of the tiled mountains, four of the tower, two of the lower flag.
  const expectations = [
    "R.....G./.......B/.....RG.",
    ".....G.R/.....BGR/....RG..",
    ".....G.R/...BGR../...RG...",
  ];
  for (const i of [2, 0, 1]) {
    const png = PNG.sync.read(readFileSync(join(out.path, "frames", "00" + i + ".png")));
    assert.deepEqual(png.data, pixels(expectations[i]), "frame " + i);
  }
  assert.equal(r.frame(flag, "fly").get(0, 0), rgba(palette.G));
  assert.deepEqual(r.playback(p.animations.pan, p.animations.pan.actors![0]).samples[2], {
    x: 8,
    y: 1,
    frame: 0,
  });
});

test("A mirrored projected detail can be partially visible, covered by another actor or outside", () => {
  const flag = mark();
  const scene = newProject({
    id: "duet",
    width: 5,
    height: 2,
    palette,
    layers: [{ name: "land", ops: ["dot B 2 0"] }],
  });
  const actor = { project: flag.id, animation: "base", x: 1, y: 0, flip: true };
  animate(scene, "pan", {
    durations: [70, 80, 90],
    actors: [
      actor,
      {
        ...actor,
        x: 5,
        path: [
          [1, 1, 0],
          [2, 5, 0],
        ],
      },
    ],
    camera: {
      keys: [
        { frame: 0, x: 2.5, y: 0, zoom: 2 },
        { frame: 1, x: 2.5, y: 0 },
        { frame: 2, x: 3, y: 0 },
      ],
    },
    cels: { "0": ["dot W 0 0"] },
  });
  const r = new Renderer(() => flag);
  const { rows } = trackDetails(r, scene, "pan", [
    { name: "eye", source: "requested", actor: 0, layer: "ink", at: [0, 0] },
    { name: "land", source: "requested", layer: "land", at: [2, 0] },
  ]);
  assert.deepEqual(rows[0].samples, [
    { state: "visible", at: [0, 1] },
    { state: "occluded", at: [0, 0], by: "actor1/mark/ink" },
    { state: "clipped", at: [-2, 0] },
  ]);
  assert.deepEqual(rows[1].samples[1], { state: "occluded", at: [0, 0], by: "actor1/mark/ink" });
  assert.deepEqual(rows[1].samples[2], { state: "clipped", at: [-2, 0] });
});

function courier(): Project {
  const p = newProject({
    id: "courier",
    width: 12,
    height: 10,
    palette,
    layers: [
      { name: "torso", ops: ["box B 2 1 3 6"] },
      { name: "arm", ops: [] },
    ],
  });
  p.rig = {
    arm: {
      kind: "arm",
      parent: "torso",
      root: [3, 3],
      upper: 2,
      lower: 2,
      width: 2,
      bend: "right",
      colors: "RGBW",
    },
  };
  animate(p, "reach", { durations: [100, 100], targets: { arm: [[7, 3]] } });
  return p;
}
test("Zoomed skeleton and actual hand stay registered, measurements stay in world space", () => {
  const p = courier(),
    r = new Renderer(() => p);
  const original = motion(r, p, "reach");
  p.animations.reach.camera = { keys: [{ frame: 0, x: 3.5, y: 2, zoom: 2 }] };
  const image = r.frame(p, "reach"),
    overlay = r.overlay(new Raster(12, 10), p, "reach", 0);
  for (const x of [7, 8])
    for (const y of [2, 3]) {
      assert.notEqual(image.get(x, y), 0);
      assert.equal(overlay.get(x, y), rgba("43ffb0"));
    }
  assert.deepEqual(motion(r, p, "reach"), original);
  const stage = newProject({ id: "stage", width: 12, height: 10, palette });
  animate(stage, "reach", {
    durations: [100],
    actors: [{ project: p.id, animation: "reach", x: 5, y: 0, flip: true }],
    camera: { keys: [{ frame: 0, x: 10, y: 2, zoom: 2 }], actors: { 0: 0.5 } },
  });
  const sprite = r.frame(stage, "reach"),
    guides = r.overlay(new Raster(12, 10), stage, "reach", 0);
  assert.notEqual(sprite.get(8, 4), 0);
  assert.equal(guides.get(8, 4), rgba("43ffb0"));
});

test("Depth, rotation and tracked artwork beyond the nominal stage follow a fractional pan", () => {
  const p = newProject({
    id: "tower",
    width: 6,
    height: 4,
    palette,
    layers: [
      { name: "sun", ops: ["dot G 1 1"], pivot: [1, 1], z: 2, rotation: "stable" },
      { name: "cloud", ops: ["dot B 1 1"], z: 1 },
    ],
  });
  animate(p, "shot", {
    durations: [100],
    camera: { keys: [{ frame: 0, x: 6.5, y: 0.5, zoom: 2 }] },
    tracks: { sun: [[7, 0, 90]], cloud: [[7, 0]] },
  });
  const r = new Renderer(() => p);
  const image = r.frame(p, "shot");
  assert.deepEqual(
    Array.from(image.data).flatMap((c, i) => (c ? [i] : [])),
    [9, 10, 15, 16],
  );
  assert.equal(image.get(3, 1), rgba(palette.G));
  assert.equal(image.clipped, 0);
  assert.equal(r.layerIds(p, "shot", 0)[9], 1);
});

test("Local effects follow parallax outside the original stage, weather and final cels stay on screen", () => {
  const flag = mark();
  const p = newProject({ id: "light", width: 32, height: 16, palette });
  const r = new Renderer(() => flag);
  const camera = { keys: [{ frame: 0, x: 60, y: 0, zoom: 2 }], actors: { 0: 0.5 } };
  animate(p, "flash", {
    durations: [100, 100],
    actors: [{ project: flag.id, animation: "base", x: 36, y: 4 }],
    camera,
    effects: [{ kind: "impact", actor: 0, id: "hit", colors: "W", radius: 2, seed: 7 }],
    cels: { 0: ["dot B 31 15"] },
  });
  const image = r.frame(p, "flash");
  assert.equal(image.get(31, 15), rgba(palette.B));
  // The actor's center is x=37. With a 30-pixel pan and 2x zoom it lands on x=14.
  for (const x of [14, 15]) for (const y of [8, 9]) assert.equal(image.get(x, y), rgba(palette.W));
  animate(p, "rain", { durations: [100, 100], effects: [{ kind: "rain", id: "shower", seed: 3 }] });
  const rain = r.frame(p, "rain").data;
  assert.ok(rain.some(Boolean));
  animate(p, "rain", { camera: { keys: camera.keys } });
  assert.deepEqual(r.frame(p, "rain").data, rain);
});

test("A lit source pixel outside the initial canvas still emits a sharp block when followed by camera", () => {
  const p = newProject({
    id: "lit",
    width: 6,
    height: 4,
    palette,
    layers: [{ name: "lamp", ops: ["dot R 0 0"] }],
  });
  p.materials = { glow: { ramp: "RG", layers: ["lamp"] } };
  animate(p, "pan", {
    durations: [100],
    lights: [{ at: [11, 1], radius: 2, steps: 1 }],
    tracks: { lamp: [[11, 1]] },
    camera: { keys: [{ frame: 0, x: 10.5, y: 1, zoom: 2 }] },
  });
  const f = new Renderer(() => p).frame(p, "pan");
  for (const x of [1, 2]) for (const y of [0, 1]) assert.equal(f.get(x, y), rgba(palette.G));
  assert.equal(f.data.filter(Boolean).length, 4);
});

test("Invalid camera references, unsupported zoom and out-of-order timeline edits fail", () => {
  const p = courier();
  const check = () => validate(p, () => p);
  const a = p.animations.reach;
  a.camera = { keys: [offset, offset] };
  assert.throws(check, /Camera keys/);
  a.camera = { keys: [{ ...offset, frame: 2 }] };
  assert.throws(check, /Camera keys/);
  a.camera = { keys: [offset], layers: { lost: 1 } };
  assert.throws(check, /Unknown camera layer/);
  a.camera = { keys: [offset], actors: { "0": 1 } };
  assert.throws(check, /Unknown camera actor/);
  a.camera = { keys: [offset], layers: { arm: 0.5 } };
  assert.throws(check, /rig layers/);
  for (const zoom of [0, 1.5, 9])
    assert.equal(camera.safeParse({ keys: [{ ...offset, zoom }] }).success, false);
});
