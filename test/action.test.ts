import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, projectSchema, validate } from "../src/model.js";
import { applyAction } from "../src/action.js";
import { Renderer } from "../src/render.js";
import { rgba, type Raster } from "../src/pixels.js";

function fixture() {
  const p = newProject({
    id: "jump",
    width: 32,
    height: 32,
    palette: { A: "da6753", B: "f6d78e", C: "245073" },
    layers: [
      { name: "wall", ops: ["dot C 1 1"] },
      { name: "hat", ops: ["box A 12 13 9 10", "dot B 14 15"], protect: [[14, 15]] },
    ],
  });
  animate(p, "hit", { durations: Array(10).fill(80), cels: { 3: ["dot C 6 8"] } });
  return p;
}
function bounds(img: Raster) {
  let x = img.w,
    y = img.h,
    r = -1,
    b = -1;
  for (let j = 0; j < img.h; j++)
    for (let i = 0; i < img.w; i++)
      if (img.get(i, j)) {
        x = Math.min(x, i);
        y = Math.min(y, j);
        r = Math.max(r, i);
        b = Math.max(b, j);
      }
  return [x, y, r, b];
}

test("Action marks adjust real frame times exactly while preserving other clip data", () => {
  const p = fixture();
  const report = applyAction(p, "hit", {
    start: 1,
    contact: 4,
    follow: 5,
    recovery: 7,
    end: 8,
    cue: "land",
    timing: { anticipation: 200, contact: 160, recovery: 90 },
  });
  const a = p.animations.hit;
  assert.deepEqual(a.durations, [80, 70, 60, 70, 160, 80, 80, 50, 40, 80]);
  assert.deepEqual(
    report.phases?.map((v) => [v.phase, v.atMs, v.durationMs]),
    [
      ["anticipation", 80, 200],
      ["contact", 280, 160],
      ["follow", 440, 160],
      ["recovery", 600, 90],
    ],
  );
  assert.equal(report.durationMs, 770);
  assert.equal(report.atMs, 280);
  assert.equal(a.action?.cue, "land");
  const original = structuredClone(a.action);
  animate(p, "hit", { cels: { 8: ["dot B 7 6"] } });
  assert.deepEqual(p.animations.hit.action, original);
  validate(projectSchema.parse(p), () => p);
  const durations = p.animations.hit.durations;
  applyAction(p, "hit", { clear: true });
  assert.equal(p.animations.hit.action, undefined);
  assert.deepEqual(p.animations.hit.durations, durations);
  assert.deepEqual(p.animations.hit.cels[3], ["dot C 6 8"]);
});

test("Anticipation, extension, anchored compression and recoil affect selected paint without new colors", () => {
  const p = fixture(),
    r = new Renderer(() => p);
  const plain = r.frame(p, "hit", 0, "hat");
  const base = bounds(plain);
  applyAction(p, "hit", {
    contact: 4,
    follow: 5,
    recovery: 7,
    deform: [{ layer: "hat", strength: 25, offset: [-4, 0] }],
  });
  const pose = (i: number) => r.frame(p, "hit", i, "hat");
  const contact = pose(4);
  assert.deepEqual(bounds(contact), [11, 15, 21, 22]);
  assert.equal(contact.get(13, 17), rgba(p.palette.B));
  assert.deepEqual([...new Set(contact.data)].sort(), [0, rgba(p.palette.A), rgba(p.palette.B)].sort());
  assert.ok(bounds(pose(2))[0] < base[0]);
  assert.ok(bounds(pose(3))[1] < base[1]);
  assert.ok(bounds(pose(5))[0] > base[0]);
  assert.deepEqual(pose(9).data, plain.data);
  assert.deepEqual(pose(0).data, plain.data);
  assert.deepEqual(pose(4).data, contact.data);
  assert.equal(r.frame(p, "hit", 4).get(1, 1), rgba(p.palette.C));
});

test("Manual scales interpolate by elapsed time and smear edits stay isolated below final cels", () => {
  const p = fixture(),
    r = new Renderer(() => p);
  p.animations.hit.durations[0] = 20;
  applyAction(p, "hit", {
    deform: [
      {
        layer: "hat",
        anchor: [16, 22],
        keys: [
          [0, 100, 100],
          [2, 100, 50],
        ],
      },
    ],
    smears: [
      {
        frame: 3,
        path: [
          [3, 8],
          [10, 2],
          [24, 8],
        ],
        width: 3,
        colors: "AB",
        ops: ["dot - 1 1", "dot B 6 8"],
      },
      { frame: 4, ops: ["dot B 0 0"] },
    ],
  });
  assert.deepEqual(bounds(r.frame(p, "hit", 1, "hat")), [12, 14, 20, 22]);
  const img = r.frame(p, "hit", 3);
  assert.equal(img.get(1, 1), rgba(p.palette.C));
  assert.equal(img.get(6, 8), rgba(p.palette.C));
  assert.equal(img.get(24, 8), rgba(p.palette.B));
  assert.ok(img.get(12, 5));
  assert.equal(r.frame(p, "hit", 3, "hat").get(24, 8), 0);
  assert.equal(r.frame(p, "hit", 4).get(24, 8), 0);
  assert.equal(r.frame(p, "hit", 4).get(0, 0), rgba(p.palette.B));
  assert.equal(r.frame(p, "hit", 5).get(0, 0), 0);
});

test("Invalid action phases, durations, scale keys and paint fail atomically", () => {
  const p = fixture();
  applyAction(p, "hit", {});
  const before = structuredClone(p);
  for (const settings of [
    { start: 4, contact: 4 },
    { contact: 2, follow: 5, recovery: 4 },
    { end: 10 },
    { contact: 4, timing: { anticipation: 40 } },
    { timing: { follow: 51 } },
    { deform: [{ layer: "missing" }] },
    { deform: [{ layer: "hat" }, { layer: "hat" }] },
    {
      deform: [
        {
          layer: "hat",
          keys: [
            [2, 100, 100],
            [1, 100, 100],
          ],
        },
      ],
    },
    {
      smears: [
        {
          frame: 3,
          path: [
            [1, 1],
            [9, 9],
          ],
          colors: "X",
        },
      ],
    },
    { smears: [{ frame: 2, ops: ["box Q 1 1 2 3"] }] },
    { smears: [{ frame: 12, ops: ["dot A 3 8"] }] },
    { clear: true, contact: 1 },
  ])
    assert.throws(() => applyAction(p, "hit", settings));
  assert.deepEqual(p, before);
  animate(p, "hit", { durations: [100, 100, 100, 100] });
  assert.throws(() => validate(p, () => p), /four phases/);
});
