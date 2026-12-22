import { test } from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, validate } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { rgba } from "../src/pixels.js";
import { setLighting, lightingOptions } from "../src/lighting.js";

const palette = { A: "111122", B: "775555", C: "eceeee", D: "df6533", E: "ffdd55" };
const actor = () =>
  newProject({
    id: "scout",
    width: 9,
    height: 9,
    palette,
    layers: [
      { name: "coat", ops: ["box B 2 2 5 5", "dot A 3 3"] },
      { name: "base", ops: ["dot B 4 7"] },
    ],
  });
const cloth = { layers: ["coat"], ramp: "ABC", lit: "ADE" };
const emitter = { at: [2, 4] as [number, number], radius: 7, steps: 1 };
test("materials stay in palette and follow screen geometry without touching the base layer cache", () => {
  const p = actor(),
    r = new Renderer(() => p);
  animate(p, "look", { durations: [40, 40, 40, 40] });
  setLighting(p, { materials: { cloth }, animation: "look", lights: [emitter] });
  validate(p, () => p);
  const f = r.frame(p, "look");
  assert.equal(f.get(2, 4), rgba(palette.E));
  assert.equal(f.get(3, 3), rgba(palette.D));
  assert.equal(f.get(6, 4), rgba(palette.B));
  assert.equal(f.get(4, 7), rgba(palette.B));
  assert.equal(f.get(1, 1), 0);
  assert.equal(r.frame(p).get(2, 4), rgba(palette.B));
  assert.deepEqual(r.frame(p, "look").data, f.data);
});
test("rim light only picks the facing edge, shade shifts down, flicker follows elapsed time", () => {
  const p = actor(),
    r = new Renderer(() => p);
  animate(p, "glow", { durations: [40, 60, 30, 70] });
  setLighting(p, {
    materials: { steel: { ...cloth, rim: 1 } },
    animation: "glow",
    lights: [{ at: [1, 4], radius: 16, steps: 2, flicker: 1 }],
  });
  const lit = r.frame(p, "glow");
  assert.equal(lit.get(2, 4), rgba(palette.E));
  assert.equal(lit.get(3, 4), rgba(palette.B));
  assert.equal(lit.get(6, 4), rgba(palette.B));
  assert.equal(r.frame(p, "glow", 2).get(2, 4), rgba(palette.B));
  setLighting(p, { animation: "glow", lights: [{ at: [1, 4], radius: 16, steps: -1 }] });
  assert.equal(r.frame(p, "glow").get(2, 4), rgba(palette.A));
});
test("world light follows a moving effect, respects a flipped actor and recomputes when a source frame repeats", () => {
  const p = actor(),
    scene = newProject({ id: "forest", width: 18, height: 9, palette: {} });
  setLighting(p, { materials: { cloth } });
  animate(scene, "fire", {
    durations: [80, 80, 80],
    actors: [
      { project: "scout", animation: "base", x: 0, y: 0, flip: true },
      { project: "scout", animation: "base", x: 0, y: 0, path: [[2, 8, 0]] },
    ],
    effects: [{ kind: "fire", id: "lamp", actor: 1, at: [0, 0], plane: "back", start: 0, end: 1 }],
  });
  setLighting(scene, { animation: "fire", lights: [{ effect: "lamp", radius: 4, steps: 1 }] });
  validate(scene, () => p);
  const r = new Renderer(() => p);
  assert.equal(r.frame(scene, "fire", 1).get(3, 4), rgba(palette.B));
  assert.equal(r.frame(scene, "fire", 0).get(3, 4), rgba(palette.E));
  assert.equal(r.frame(scene, "fire", 2).get(3, 4), rgba(palette.B));
  assert.equal(r.frame(scene, "fire", 1).get(8, 4), rgba(palette.E));
});
test("two mirrored instances respond in scene space on the side facing the same light", () => {
  const p = actor(),
    scene = newProject({ id: "mirror", width: 18, height: 9, palette: {} });
  setLighting(p, { materials: { cloth } });
  animate(scene, "duo", {
    durations: [80],
    actors: [
      { project: "scout", animation: "base", x: 0, y: 0 },
      { project: "scout", animation: "base", x: 9, y: 0, flip: true },
    ],
  });
  setLighting(scene, { animation: "duo", lights: [{ at: [8, 4], radius: 7, steps: 1, only: ["cloth"] }] });
  const img = new Renderer(() => p).frame(scene, "duo");
  assert.deepEqual(
    [2, 6, 11, 15].map((x) => img.get(x, 4)),
    [palette.B, palette.E, palette.E, palette.B].map(rgba),
  );
});
test("ambiguous masks, stale effect links and absent colors fail validation", () => {
  for (const patch of [
    { materials: { cloth, metal: cloth } },
    { materials: { a: { ramp: "AZ" } } },
    { materials: { a: { ...cloth, lit: "AB" } } },
    { materials: { a: { ...cloth, layers: ["missing"] } } },
    { lights: [{ effect: "fire", steps: 2, radius: 5 }] },
    { lights: [{ ...emitter, end: 2 }] },
    { lights: [{ steps: 2, radius: 20 }] },
  ]) {
    const p = actor();
    setLighting(p, lightingOptions.parse(patch));
    assert.throws(() => validate(p, () => p));
  }
});
