import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PNG } from "pngjs";
import { animate, newProject, projectSchema, validate } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { rgba } from "../src/pixels.js";
import { Store } from "../src/store.js";
import { exportClip } from "../src/export.js";
import { effect, effectPosition, effectWindow, isBurst, kinds, type Effect } from "../src/vfx.js";

const palette = { A: "182434", B: "80614d", C: "d7ba82", D: "fff8b6", X: "50ffff" };
function canvas(id = "test") {
  return newProject({ id, palette, width: 48, height: 40 });
}
const fx: Effect = { id: "strike", kind: "impact", colors: "X", at: [8, 8] };

test("All presets are deterministic for random frame access and exact repeated phases", () => {
  const p = canvas(),
    renderer = new Renderer(() => p);
  const seen = new Set<string>();
  for (const kind of kinds) {
    const e: Effect = { id: "fx", kind, cycles: 2, seed: 0 };
    animate(p, kind, { durations: [40, 100, 60, 120, 40, 100, 60, 120], effects: [e] });
    const middle = renderer.frame(p, kind, 3).data;
    const all = renderer.all(p, kind);
    assert.deepEqual(middle, all[3].data, kind);
    assert.ok(all[0].data.some(Boolean), kind + " invisible start");
    assert.ok(
      all.some((frame) => frame.data.some((c, j) => c !== all[0].data[j])),
      kind + " static",
    );
    for (let i = 0; i < 4; i++) assert.deepEqual(all[i].data, all[i + 4].data, kind);
    for (const frame of all) {
      assert.equal(frame.clipped, 0, kind);
      assert.ok(
        frame.data.every((c) => !c || c >>> 24 === 255),
        kind,
      );
    }
    seen.add(all[1].data.join(","));
  }
  assert.equal(seen.size, kinds.length);
  assert.deepEqual(kinds.filter(isBurst).sort(), ["dust", "impact", "magic", "ripple", "splash"]);
  validate(projectSchema.parse(p), () => p);
});

test("Inclusive frame windows use elapsed milliseconds and expose the same audio interval", () => {
  const p = canvas(),
    r = new Renderer(() => p);
  const first: Effect = { ...fx, start: 1, end: 3 };
  animate(p, "a", { durations: [70, 30, 90, 120, 50], effects: [first] });
  animate(p, "b", { durations: [120, 120], effects: [fx] });
  assert.deepEqual(effectWindow(first, p.animations.a.durations), { startMs: 70, endMs: 310 });
  assert.deepEqual(effectWindow(fx, p.animations.b.durations), { startMs: 0, endMs: 240 });
  assert.throws(() => effectWindow(first, [80]), /outside/);
  const frames = r.all(p, "a");
  for (const i of [0, 4]) assert(!frames[i].data.some(Boolean));
  assert.equal(frames[1].get(8, 8), rgba(palette.X));
  assert.deepEqual(frames[1].data, r.frame(p, "b", 0).data);
  assert.deepEqual(frames[3].data, r.frame(p, "b", 1).data);
  for (const f of frames) assert.ok(f.data.every((c) => !c || c === rgba(palette.X)));
  animate(p, "b", { durations: [100, 100] });
  assert.deepEqual(p.animations.b.effects, [fx]);
  animate(p, "b", { effects: [] });
  assert.equal(p.animations.b.effects, undefined);
  assert(!r.frame(p, "b", 0).data.some(Boolean));
});

test("Effect planes honor layers, actor occlusion, visibility maps, isolated layers and final cels", () => {
  const p = canvas(),
    sprite = canvas("star"),
    r = new Renderer(() => sprite);
  p.layers = [{ name: "bg", ops: ["dot A 8 8"] }];
  sprite.layers = [{ name: "star", ops: ["dot B 8 8"] }];
  const actor = { project: sprite.id, animation: "base", x: 0, y: 0 };
  animate(p, "back", { durations: [100], effects: [{ ...fx, plane: "back" }] });
  animate(p, "middle", { durations: [100], effects: [{ ...fx, plane: "middle" }], actors: [actor] });
  animate(p, "front", { durations: [100, 100], effects: [fx], actors: [actor], cels: { 1: ["dot D 8 8"] } });
  validate(p, () => sprite);
  assert.equal(r.frame(p, "back").get(8, 8), rgba(palette.A));
  assert.equal(r.frame(p, "middle").get(8, 8), rgba(palette.B));
  assert.equal(r.frame(p, "front").get(8, 8), rgba(palette.X));
  assert.equal(r.frame(p, "front", 1).get(8, 8), rgba(palette.D));
  assert.equal(r.layerIds(p, "back", 0)[8 * p.width + 8], 1);
  assert.equal(r.layerIds(p, "front", 0)[8 * p.width + 8], 0);
  assert.deepEqual(r.frame(p, "front", 0, "bg").data, r.frame(p, "base").data);
});

test("Anchors follow rotating bones, hidden limbs and mirrored retimed scene actors", () => {
  const p = canvas(),
    sprite = canvas("hero"),
    r = new Renderer(() => sprite);
  sprite.layers = [
    { name: "body", ops: [] },
    { name: "hand", ops: [] },
  ];
  sprite.bones = { wrist: { pivot: [10, 8] } };
  sprite.rig = {
    hand: {
      parent: "body",
      root: [10, 8],
      upper: 4,
      lower: 4,
      kind: "arm",
      width: 2,
      bend: "right",
      colors: "ABCD",
    },
  };
  animate(sprite, "wave", {
    durations: [80, 80, 80],
    keys: {
      bones: {
        wrist: [
          [0, 1, 0, 90],
          [1, 2, 0, 0],
        ],
      },
      ik: {
        hand: [
          [0, 10, 16],
          [1, 18, 8],
        ],
      },
    },
    tracks: { body: [[0, 0], [0, 0], false] },
  });
  const hand: Effect = { ...fx, at: [1, 0], actor: 0, limb: "hand" };
  const wrist: Effect = { ...fx, id: "wand", bone: "wrist", at: [2, 0], actor: 0, cycles: 3 };
  animate(p, "show", {
    durations: [80, 80, 80],
    actors: [{ project: "hero", animation: "wave", offsetMs: 80, x: 2, y: 3, flip: true, path: [[2, 6, 3]] }],
    effects: [hand, wrist],
  });
  validate(sprite, () => sprite);
  validate(p, () => sprite);
  assert.deepEqual(effectPosition(r, p, "show", 0, hand), [30, 11]);
  assert.deepEqual(effectPosition(r, p, "show", 0, { ...hand, joint: "joint" }), [34, 11]);
  assert.deepEqual(effectPosition(r, p, "show", 0, { ...hand, joint: "root" }), [38, 11]);
  assert.equal(r.frame(p, "show", 0).get(30, 11), rgba(palette.X));
  assert.equal(effectPosition(r, p, "show", 1, hand), undefined);
  assert.deepEqual(effectPosition(r, p, "show", 2, wrist), [42, 13]);
  assert.equal(r.frame(p, "show", 2).get(42, 13), rgba(palette.X));
  delete sprite.bones;
  assert.throws(() => new Renderer(() => sprite).frame(p, "show", 0), /Unknown effect bone/);
  assert.throws(() => validate(p, () => sprite), /Unknown effect bone/);
});

test("Invalid controls, mismatched anchors and duplicate IDs cannot invalidate saved clips", () => {
  const p = canvas();
  for (const invalid of [
    { seed: -1 },
    { at: [1] },
    { id: "../bad" },
    { kind: "unknown" },
    { radius: 0 },
    { count: 257 },
  ]) {
    assert(!effect.safeParse({ ...fx, ...invalid }).success);
  }
  for (const invalid of [
    { end: 2 },
    { start: 1, end: 0 },
    { colors: "Z" },
    { actor: 0 },
    { limb: "missing" },
    { joint: "root" },
    { bone: "absent" },
    { limb: "a", bone: "b" },
    { cycles: 3 },
  ]) {
    animate(p, "test", { durations: [80, 80], effects: [effect.parse({ ...fx, ...invalid })] });
    assert.throws(() => validate(p, () => p));
  }
  animate(p, "test", { effects: [fx, fx] });
  assert.throws(() => validate(p, () => p), /Duplicate effect/);
});

test("Effect-only projects round trip, undo and export the same pixels as a preview", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pixel-vfx-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const store = new Store(dir),
    p = canvas();
  const rain: Effect = { kind: "rain", id: "shower", wind: -7, count: 56, seed: 11 };
  animate(p, "storm", { durations: [70, 90, 120], effects: [rain, fx] });
  store.create(p);
  assert.deepEqual(store.load(p.id).animations.storm.effects, [rain, fx]);
  const r = new Renderer(store.load),
    rendered = r.frame(p, "storm", 2);
  store.change(p.id, (next) => animate(next, "storm", { effects: [{ ...rain, seed: 12 }, fx] }));
  assert.notDeepEqual(r.frame(store.load(p.id), "storm", 2).data, rendered.data);
  const restored = store.undo(p.id);
  const files = exportClip(store, restored, "storm");
  const png = PNG.sync.read(readFileSync(join(files.path, "frames", "002.png")));
  for (let i = 0; i < rendered.data.length; i++) assert.equal(png.data.readUInt32LE(4 * i), rendered.data[i]);
});
