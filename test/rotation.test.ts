import test from "node:test";
import assert from "node:assert/strict";
import { Raster, paint, rgba } from "../src/pixels.js";
import { animate, newProject, validate } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { StableRotation } from "../src/rotation.js";

const palette = { A: "ffe089", B: "826259" };
const gold = rgba(palette.A);
const pixelsOf = (img: Raster, color: number) => img.data.reduce((n, v) => n + Number(v === color), 0);

test("Quarter turns preserve every labeled pixel or report it clipped at its integer destination", () => {
  const angles = [0, 90, 180, 270, 360, -90, -180, -270];
  const stable = new StableRotation(angles);
  const src = new Raster(7, 4);
  for (let i = 0; i < src.data.length; i++) if (i % 5 !== 2) src.data[i] = 0xff000001 + i;
  for (const pivot of [
    [0, 0],
    [4, 2],
    [6, 3],
  ] as [number, number][]) {
    const [px, py] = pivot;
    for (const [dx, dy] of [
      [0, 0],
      [1, -1],
      [-3, 2],
    ]) {
      for (const [frame, angle] of angles.entries()) {
        // A clockwise quarter turn in screen coordinates swaps the axes and negates y.
        // Map each label forward with integers only, independently of both samplers.
        const result = new Uint32Array(28);
        let clipped = 0;
        for (const [i, value] of src.data.entries()) {
          if (!value) continue;
          let x = (i % 7) - px,
            y = Math.floor(i / 7) - py;
          for (let n = (angle + 360) % 360; n > 0; n -= 90) [x, y] = [-y, x];
          x += px + dx;
          y += py + dy;
          if (x < 0 || y < 0 || x >= 7 || y >= 4) clipped++;
          else result[y * 7 + x] = value;
        }
        for (const out of [src.rotated(angle, pivot, dx, dy), stable.rotate(src, frame, pivot, dx, dy)]) {
          const label = JSON.stringify({ pivot, angle, dx, dy });
          assert.deepEqual(out.data, result, label);
          assert.equal(out.clipped, clipped, label);
        }
      }
    }
  }
});

test("A single buckle pixel survives 9/10/11 degree rotation with opt-in stable sampling", () => {
  const p = newProject({
    id: "pin",
    width: 64,
    height: 64,
    palette,
    layers: [{ name: "bag", pivot: [37, 35], ops: ["box B 25 30 7 7", "dot A 28 33"] }],
  });
  animate(p, "turn", {
    durations: [40, 40, 40],
    tracks: {
      bag: [
        [0, 1, 9],
        [0, 2, 10],
        [0, 2, 11],
      ],
    },
  });
  const count = () => new Renderer(() => p).all(p, "turn").map((f) => pixelsOf(f, gold));
  assert.deepEqual(count(), [1, 0, 1]);
  p.layers[0].rotation = "nearest";
  assert.deepEqual(count(), [1, 0, 1]);
  p.layers[0].rotation = "stable";
  assert.deepEqual(count(), [1, 1, 1]);
  p.layers[0].protect = [[28, 33]];
  validate(p, () => p);
  assert.deepEqual(count(), [1, 1, 1]);
  p.layers[0].protect.push([28, 33]);
  assert.throws(() => validate(p, () => p), /Duplicate protected/);
  p.layers[0].protect = [[64, 0]];
  assert.throws(() => validate(p, () => p), /outside canvas/);
});

test("Stable rotation holds a near-tie without a one-frame flicker and supports random access", () => {
  const p = newProject({
    id: "eyes",
    width: 24,
    height: 24,
    palette,
    layers: [
      { name: "head", rotation: "stable", pivot: [12, 12], protect: [[15, 12]], ops: ["dot A 15 12"] },
    ],
  });
  p.bones = { head: { pivot: [12, 12], layers: ["head"] } };
  animate(p, "turn", {
    durations: [40, 40, 40, 40],
    keys: { bones: { head: [9, 10, 9, 10].map((deg, i) => [i, 0, 0, deg]) } },
  });
  validate(p, () => p);
  // Individually quantized displacements would alternate between zero and one.
  const r = new Renderer(() => p);
  for (const i of [3, 0, 2, 1]) {
    const f = r.frame(p, "turn", i);
    assert.equal(f.get(15, 12), gold);
    assert.deepEqual(f.data, new Renderer(() => p).frame(p, "turn", i).data);
    assert.equal(r.layerIds(p, "turn", i)[12 * 24 + 15], 1);
  }
});

test("A diagonal one-pixel contour stays connected through a full turn", () => {
  const src = paint(new Raster(48, 48), palette, ["line B 15 15 33 33"]);
  const angles = Array.from({ length: 72 }, (_, i) => i * 5 - 180);
  const plan = new StableRotation(angles);
  for (const [frame, angle] of angles.entries()) {
    const f = plan.rotate(src, frame, [24, 24]);
    assert.equal(f.clipped, 0);
    const pending = [f.data.findIndex(Boolean)],
      seen = new Set<number>();
    while (pending.length) {
      const current = pending.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      for (const dy of [-1, 0, 1])
        for (const dx of [-1, 0, 1]) {
          const next = current + dy * f.w + dx;
          if (f.data[next]) pending.push(next);
        }
    }
    assert.ok(seen.size >= 19);
    assert.equal(seen.size, f.data.filter(Boolean).length, "gap at " + angle);
    if (angle % 90 === 0) assert.deepEqual(f.data, src.rotated(angle, [24, 24]).data);
  }
});

test("Colliding protected details retain both colors and clip after translation", () => {
  const src = paint(new Raster(9, 9), palette, ["grid 5 4 AB"]);
  const plan = new StableRotation([45]);
  const f = plan.rotate(src, 0, [4, 4], 0, 0, [
    [6, 4],
    [5, 4],
  ]);
  assert.equal(f.get(5, 5), rgba(palette.B));
  assert.equal(pixelsOf(f, gold), 1);
  assert.equal(pixelsOf(f, rgba(palette.B)), 1);
  const gone = plan.rotate(src, 0, [4, 4], 65536, 0);
  assert.equal(gone.clipped, 2);
  assert.equal(gone.data.some(Boolean), false);
});
