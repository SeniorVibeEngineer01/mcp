import { test } from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, validate } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { drawingOptions, editDrawings } from "../src/drawings.js";
import { rgba } from "../src/pixels.js";
import { inspectClip, Reviews } from "../src/review.js";
import { applyAction } from "../src/action.js";
import { synchronize } from "../src/sfx/sync.js";

const project = (id: string) =>
  newProject({ id, width: 10, height: 8, palette: { A: "ff0000" }, layers: [{ name: "eye", ops: [] }] });
const eye = { width: 2, height: 1, ops: ["grid 0 0 AB"], palette: { A: "ffeedd", B: "116677" } };
const stamp = { id: "eyes", layer: "eye", drawing: "blink", at: [2, 3] };
test("local palette pages, held exposures, flip and edits before layer transforms", () => {
  const p = project("fox"),
    load = () => p;
  animate(p, "look", {
    durations: Array(8).fill(60),
    tracks: { eye: [[1, 0]] },
    layerCels: { eye: { 4: ["dot A 2 3"] } },
  });
  editDrawings(
    p,
    drawingOptions.parse({
      define: { blink: eye },
      place: [{ ...stamp, drawing: ["blink", false], animation: "look", hold: 2, flip: true }],
    }),
    load,
  );
  validate(p, load);
  const r = new Renderer(load);
  const colors = r.all(p, "look").map((f) => f.get(3, 3));
  assert.deepEqual(colors, [rgba("116677"), rgba("116677"), 0, 0, rgba("ff0000"), rgba("116677"), 0, 0]);
  assert.equal(r.frame(p).get(2, 3), 0);
});
test("shared external drawing updates change a review, detached placements retain original colors", () => {
  const p = project("fox"),
    source = project("eyes"),
    load = (id: string) => (id === p.id ? p : source);
  editDrawings(source, { define: { blink: eye } }, load);
  editDrawings(
    p,
    drawingOptions.parse({
      place: [
        { ...stamp, source: "eyes" },
        { ...stamp, id: "second", source: "eyes", at: [4, 3] },
      ],
    }),
    load,
  );
  const edits = editDrawings(p, { detach: ["second"] }, load);
  assert.deepEqual(edits.detached.second, ["second_copy1"]);
  validate(p, load);
  const reviews = new Reviews();
  reviews.record(inspectClip(new Renderer(load), p, "base"));
  editDrawings(source, { define: { blink: { ...eye, ops: ["grid 0 0 BA"] } } }, load);
  const r = new Renderer(load);
  assert.equal(r.frame(p).get(2, 3), rgba("116677"));
  assert.equal(r.frame(p).get(4, 3), rgba("ffeedd"));
  assert.ok(reviews.missing(inspectClip(r, p, "base")).includes("preview"));
  editDrawings(source, { drop: ["blink"] }, load);
  assert.throws(() => new Renderer(load).frame(p), /Missing drawing/);
});
test("missing and invalid drawing references fail without following project cycles", () => {
  for (const item of [
    { drawing: "none" },
    { animation: "unknown" },
    { end: 3 },
    { layer: "bad" },
    { source: "fox" },
    { drawing: [false] },
  ]) {
    const p = project("fox"),
      load = () => p;
    editDrawings(p, drawingOptions.parse({ define: { blink: eye }, place: [{ ...stamp, ...item }] }), load);
    assert.throws(() => validate(p, load));
  }
  assert.throws(() => drawingOptions.parse({ place: [{ ...stamp, source: "../elsewhere" }] }));
});
test("action cues follow retimed scene contacts without double triggering a matching impact", () => {
  const p = project("fox"),
    scene = project("meadow"),
    r = new Renderer(() => p);
  animate(p, "jump", {
    durations: [40, 40, 40, 40],
    effects: [{ id: "thud", kind: "impact", start: 1, end: 1 }],
  });
  applyAction(p, "jump", { contact: 1, cue: "hit", follow: 2, recovery: 3 });
  animate(scene, "loop", {
    durations: Array(16).fill(20),
    actors: [{ project: "fox", animation: "jump", x: 0, y: 0 }],
  });
  const link = { project: scene.id, animation: "loop" };
  assert.deepEqual(
    synchronize(r, scene, link, true).map((e) => [e.frame, e.kind]),
    [
      [2, "hit"],
      [10, "hit"],
    ],
  );
  assert.deepEqual(synchronize(r, scene, { ...link, effects: false }, true), []);
});
