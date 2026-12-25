import test from "node:test";
import assert from "node:assert/strict";
import { Raster, paint, rgba, hex } from "../src/pixels.js";
import { core } from "../src/core.js";

const pal = { A: "#789abc", B: "aa3377" };
const draw = (...ops: string[]) => paint(new Raster(12, 12), pal, ops);

test("Native raster rejects malformed buffers and exhausted drawing budgets without poisoning the session", () => {
  const image = new Raster(2, 2, new Uint8Array(3));
  assert.throws(() => paint(image, pal, ["dot A 0 0"]), /dimensions/);
  assert.throws(() => draw("rep 2 0 0 box A 0 0 2048 2048"), /too complex/);
  const valid = draw("grid 0 0 AB/BA");
  assert.throws(() => core.crop(valid, valid, 0, 0), /in place/);
  const copy = valid.copy(-1, -1, 3, 3);
  assert.deepEqual([...copy.data], [0, 0, 0, 0, rgba(pal.A), rgba(pal.B), 0, rgba(pal.B), rgba(pal.A)]);
});

test("A label follows its source through reflection and occlusion by two separate owners", () => {
  const layer = new Raster(4, 2);
  paint(layer, pal, ["grid 0 0 A.B./.B.A"]);
  const labels = new Raster(4, 2);
  core.markPixels(labels, layer);
  const mirror = new Raster(4, 2);
  mirror.blit(labels, 0, 0, true);
  assert.deepEqual(core.labelHits(mirror, [1, 8, 2]), [[[3, 0]], [[0, 1]], []]);
  const owners = Uint8Array.from([0, 7, 0, 9, 7, 0, 9, 0]);
  assert.deepEqual(core.faceCoverage(mirror, owners, [[0, 0]]), [
    [7, 2, 0],
    [9, 2, 1],
  ]);
  assert.throws(() => core.faceCoverage(mirror, owners.subarray(1), []), /face mask/);
  assert.throws(() => core.overlapMask(layer, owners.subarray(1)), /occupancy/);
  assert.throws(() => core.sheetCell(mirror, layer, [0, 0, 0, 0, 2], [], false), /outside/);
  assert.deepEqual(core.tileBounds(layer), [0, 0, 3, 1, 2]);
});

test("Layer ownership survives mirrored clipping, overlapping copies and alpha erasure", () => {
  const ids = new Uint8Array(6);
  const result = new Raster(3, 2, ids);
  result.owner = 7;
  paint(result, pal, ["grid 0 0 AB", "copy 0 0 2 1 1 0", "dot - 1 0"]);
  result.owner = 11;
  result.blit(result.copy(0, 0, 3, 1), -1, 1, true);
  assert.equal(result.clipped, 1);
  assert.deepEqual([...ids], [7, 0, 7, 0, 11, 0]);
  assert.equal(result.get(1, 1), rgba(pal.A));
});

test("rasterizes filled shapes, paths, grids, repeats and erasing", () => {
  const im = draw(
    "box A 1 1 4 4",
    "poly B 1 1 4 1 4 4",
    "line - 2 2 3 3",
    "oval A 6 6 5 5",
    "rep 3 2 0 grid 1 8 A./.B",
  );
  assert.equal(hex(im.get(3, 1)), "#aa3377");
  assert.equal(im.get(2, 2), 0);
  assert.equal(im.get(6, 6), 0);
  assert.equal(im.get(6, 9), rgba(pal.B));
  assert.equal(hex(im.get(8, 8)), pal.A);
  assert.equal(im.clipped, 0);
});

test("region edits use a snapshot and integer rotation respects the pivot", () => {
  const im = draw(
    "grid 0 0 AB",
    "move 0 0 2 1 1 0",
    "flipX 1 0 2 1",
    "copy 1 0 2 1 0 1",
    "recolor B A 1 0 1 1",
  );
  assert.equal(im.get(0, 0), 0);
  assert.equal(im.get(1, 0), rgba(pal.A));
  assert.equal(im.get(1, 1), rgba(pal.B));
  assert.equal(im.rotated(90, [1, 1]).get(2, 1), rgba(pal.A));
});

test("invalid commands fail and clipping is counted", () => {
  assert.throws(() => draw("grid144...A../.A.."), /Separate tokens with spaces/);
  assert.throws(() => draw("dot Z 2 2"), /Unknown color/);
  assert.throws(() => draw("rep 10 1 0 rep 5 0 1 dot A 0 0"), /Invalid/);
  assert.throws(() => draw("box A 1 2 4"), /Invalid/);
  assert.equal(draw("line A -1 0 12 0").clipped, 2);
});
