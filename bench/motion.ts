// Run the same read-only MCP handler with both engines in this process.
// Exclude process startup and MCP transport. Include image encoding, the TS
// recheck and path drawings in the total. Alternate the order after warmup.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Store } from "../src/store.js";
import { motionTool } from "../src/optimize-tool.js";
import { motionAddon } from "../src/native-motion.js";
import { id, name } from "../src/model.js";

const [
  root = "runs/boxvergleich/artwork",
  projectId = "boxerin-tiefenschlag",
  clip = "tiefenschlag",
  count = "6",
] = process.argv.slice(2);
const iterations = Number(count);
assert.ok(Number.isInteger(iterations) && iterations > 0 && iterations <= 100, "Use 1 to 100 iterations");
const project = id.parse(projectId),
  animation = name.parse(clip);
const file = join(root, project + ".json");
const original = readFileSync(file);
motionAddon();
const run = motionTool(new Store(root));
type Backend = "rust" | "typescript";
function measure(backend: Backend) {
  process.env.PIXELART_MOTION = backend;
  const start = performance.now();
  const response = run({ project, animation, previewOnly: true, maxMs: 25000 });
  const totalMs = performance.now() - start;
  const { data } = response;
  assert.ok("variants" in data && response.images);
  assert.equal(data.backend, backend, "Choose a spatial clip supported by both backends.");
  assert.notEqual(data.stop, "time", "Cannot compare time-limited results.");
  const { searchMs, elapsedMs, workers, backend: actual, ...result } = data;
  return {
    timing: { backend: actual, workers, searchMs, validatedMs: elapsedMs, totalMs: Math.round(totalMs) },
    result,
    images: response.images,
  };
}
const baseline = measure("typescript");
function check(backend: Backend) {
  const { timing, result, images } = measure(backend);
  assert.deepEqual(result, baseline.result, "Motion selection or measurements differ");
  assert.equal(images.length, baseline.images.length);
  for (const [i, image] of images.entries())
    assert.ok(image.equals(baseline.images[i]), "Preview differs at index " + i);
  return timing;
}
check("rust");
const samples: ReturnType<typeof check>[] = [];
for (let i = 0; i < iterations; i++) {
  const order: Backend[] = i % 2 ? ["rust", "typescript"] : ["typescript", "rust"];
  for (const backend of order) samples.push(check(backend));
}
assert.deepEqual(readFileSync(file), original);
function median(values: number[]) {
  const a = values.sort((a, b) => a - b),
    mid = a.length >> 1;
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}
const summary = (backend: Backend) => {
  const rows = samples.filter((r) => r.backend === backend);
  return {
    workers: rows[0].workers,
    searchMs: median(rows.map((r) => r.searchMs)),
    validatedMs: median(rows.map((r) => r.validatedMs)),
    totalMs: median(rows.map((r) => r.totalMs)),
  };
};
const { tested, rendered, variants } = baseline.result;
console.log(
  JSON.stringify(
    {
      node: process.version,
      platform: process.platform,
      project,
      animation,
      iterations,
      tested,
      rendered,
      variants: variants.length,
      images: baseline.images.length,
      pngBytes: baseline.images.reduce((n, image) => n + image.length, 0),
      median: { typescript: summary("typescript"), rust: summary("rust") },
      samples,
    },
    null,
    2,
  ),
);
