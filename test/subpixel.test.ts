import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, validate, type Animation } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { rgba } from "../src/pixels.js";
import { subpixel } from "../src/subpixel.js";
import { transition } from "../src/transition.js";

const palette = { A: "131617", B: "374049", C: "87c4c0", D: "a5ffe9" };
function fixture() {
  return newProject({
    id: "breath",
    width: 12,
    height: 12,
    palette,
    layers: [{ name: "chest", ops: ["box A 2 3 3 1"], pivot: [2, 3], rotation: "stable" }],
  });
}
type Track = NonNullable<Animation["subpixel"]>[number];
const shade: Track = {
  layer: "chest",
  pixels: [
    [2, 3],
    [3, 3],
    [2, 4],
  ],
  ramp: "ABCD",
  keys: [
    [0, 0],
    [3, 3],
  ],
};

test("Palette shifts follow elapsed time across the seam and never change opacity or cache state", () => {
  const p = fixture();
  animate(p, "idle", { durations: [20, 20, 160, 160, 20, 20], subpixel: [shade] });
  validate(p, () => p);
  const r = new Renderer(() => p);
  for (const [i, c] of ["A", "A", "B", "D", "B", "A"].entries()) {
    const f = r.frame(p, "idle", i);
    assert.equal(f.get(2, 3), rgba(palette[c as keyof typeof palette]));
    assert.equal(f.get(3, 3), f.get(2, 3));
    assert.equal(f.get(4, 3), rgba(palette.A));
    assert.equal(f.get(2, 4), 0);
    assert.equal(f.data.filter(Boolean).length, 3);
  }
  r.frame(p, "idle", 3);
  assert.equal(r.frame(p).get(2, 3), rgba(palette.A));
  animate(p, "idle", { subpixel: [] });
  assert.equal(r.frame(p, "idle", 3).get(2, 3), rgba(palette.A));
});

test("Step shading follows source pixels through a pose and respects cel erasures and reset", () => {
  const p = fixture();
  animate(p, "idle", {
    durations: [100, 100, 100],
    tracks: { chest: [[3, 2, 90]] },
    layerCels: { chest: { 0: ["dot - 2 3"] } },
    subpixel: [
      {
        ...shade,
        mode: "step",
        keys: [
          [0, 2],
          [2, -1],
        ],
      },
    ],
  });
  validate(p, () => p);
  const frames = new Renderer(() => p).all(p, "idle");
  assert.equal(frames[0].get(5, 5), 0);
  assert.equal(frames[0].get(5, 6), rgba(palette.C));
  assert.equal(frames[1].get(5, 5), rgba(palette.C));
  assert.equal(frames[2].get(5, 5), rgba(palette.A));
});

test("Invalid shade ramps, coordinates, overlapping pixels and keys are rejected", () => {
  const p = fixture();
  for (const [patch, re] of [
    [{ layer: "absent" }, /Unknown subpixel layer/],
    [{ ramp: "ABXZ" }, /Unknown subpixel color/],
    [{ pixels: [[12, 0]] }, /outside layer/],
    [
      {
        pixels: [
          [2, 3],
          [2, 3],
        ],
      },
      /Overlapping/,
    ],
    [{ keys: [[4, 3]] }, /within/],
    [
      {
        keys: [
          [0, 3],
          [0, 2],
        ],
      },
      /increase/,
    ],
    [{ keys: [[0, 4]] }, /outside ramp/],
    [{ keys: [[0, -1]] }, /outside ramp/],
  ] as [Partial<Track>, RegExp][]) {
    animate(p, "idle", { durations: [50, 50, 50, 50], subpixel: [{ ...shade, ...patch }] });
    assert.throws(() => validate(p, () => p), re);
  }
  assert.throws(() => subpixel.parse([{ ...shade, pixels: [[1, 2, 3]] }]));
  assert.throws(() => subpixel.parse([{ ...shade, keys: [[1, 0.5]] }]));
});

test("Subpixel tracks retain source colors across cuts and interpolate matching ramps", () => {
  const p = fixture();
  animate(p, "low", {
    durations: [80, 80],
    subpixel: [
      {
        ...shade,
        mode: "step",
        keys: [
          [0, 1],
          [1, -1],
        ],
      },
      {
        ...shade,
        mode: "step",
        keys: [
          [0, -1],
          [1, 0],
        ],
      },
    ],
  });
  animate(p, "high", { durations: [80, 80], subpixel: [{ ...shade, keys: [[0, 3]] }] });
  transition(p, "blend", { from: "low", to: "high", loop: false, frames: 2, ms: 80, easing: "linear" });
  validate(p, () => p);
  const r = new Renderer(() => p);
  const result = r.all(p, "blend").map((f) => f.get(2, 3));
  assert.deepEqual(result, [palette.B, palette.A, palette.B, palette.C, palette.D, palette.D].map(rgba));
  animate(p, "rest", { durations: [80, 80] });
  transition(p, "stop", { from: "high", to: "rest", loop: false, frames: 2, ms: 80 });
  validate(p, () => p);
  assert.deepEqual(r.frame(p, "stop", 4).data, r.frame(p, "rest", 0).data);
});
