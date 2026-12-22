import test from "node:test";
import assert from "node:assert/strict";
import { Raster, paint, rgba, hex } from "../src/pixels.js";

const pal = { A: "#789abc", B: "aa3377" };
const draw = (...ops: string[]) => paint(new Raster(12, 12), pal, ops);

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
