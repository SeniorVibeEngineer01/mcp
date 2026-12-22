import test from "node:test";
import assert from "node:assert/strict";
import { paint, Raster } from "../src/pixels.js";
import { scanPixels } from "../src/pixelcheck.js";
const palette = { A: "323232", B: "505050", C: "838383", X: "ffffff" };
const draw = (...ops: string[]) => paint(new Raster(12, 10), palette, ops);
const inspect = (...ops: string[]) => scanPixels([draw(...ops)], 12);

test("Detached islands use diagonal connectivity, while enclosed pinholes and loose ink are distinct", () => {
  const a = inspect("dot A 0 0 2 2 3 3 4 4 8 3 9 4 10 5 11 6");
  assert.equal(a.counts.isolated, 1);
  assert.equal(a.counts.cluster, 1);
  assert.deepEqual(a.findings.find((f) => f.kind === "isolated")?.at, [0, 0]);
  assert.deepEqual(a.findings.find((f) => f.kind === "cluster")?.at, [2, 2]);
  const b = inspect("box A 1 1 10 8", "dot - 5 6", "dot B 8 3");
  assert.equal(b.counts.gap, 1);
  assert.equal(b.counts.isolated, 1);
  assert.equal(b.counts.shade, 0);
  assert.equal(inspect("box A 1 1 10 8", "box B 6 1 5 8", "dot X 5 4").counts.shade, 1);
});

test("Staircase checks distinguish a pinched step, outline thickness and parallel color ramps", () => {
  const stairs = inspect("box A 1 2 2 5", "box A 3 3 1 4", "box A 4 4 2 3");
  assert(stairs.findings.some((f) => f.kind === "stairs" && f.at[0] === 3 && f.at[1] === 3));
  assert.equal(inspect("box A 1 2 2 5", "box A 3 3 2 4", "box A 5 4 2 3").counts.stairs, 0);
  assert(inspect("box A 2 1 5 2", "box A 3 3 4 1", "box A 4 4 3 2").counts.stairs > 0);
  const outline = inspect("box A 2 1 7 4", "box B 2 2 7 3", "dot A 4 2");
  assert(outline.findings.some((f) => f.kind === "thickness" && f.at[0] === 4 && f.at[1] === 1));
  assert.equal(inspect("box A 2 2 7 1", "box B 2 3 7 1", "box C 2 4 7 1").counts.banding, 0);
  assert(inspect("grid 2 1 AAA.../BBBAAA/CCCBBB/...CCC").counts.banding > 0);
});

test("A one-frame blink at the loop seam needs a stationary neighborhood", () => {
  const a = draw("box A 1 1 6 6"),
    b = draw("box A 1 1 6 6", "dot B 3 3");
  const { counts, findings } = scanPixels([b, a, a], 1);
  assert.equal(counts.flicker, 1);
  assert.deepEqual(findings, [{ kind: "flicker", frame: 0, at: [3, 3] }]);
  assert.equal(scanPixels([draw("dot X 1 1"), draw("dot X 2 1"), draw("dot X 3 1")], 1).counts.flicker, 0);
});
