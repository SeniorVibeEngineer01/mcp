import { test } from "node:test";
import assert from "node:assert/strict";
import { ReadSession } from "../src/read-session.js";
import { newProject } from "../src/model.js";
import { editDrawings } from "../src/drawings.js";
import { Reviews } from "../src/review.js";
import { Raster, rgba } from "../src/pixels.js";
import { core } from "../src/core.js";

test("Repeated cold reads see same-size external changes, deletion, and restoration", () => {
  const make = (id: string) =>
    newProject({ id, width: 5, height: 4, palette: { A: "801111" }, layers: [{ name: "body", ops: [] }] });
  const p = make("fox"),
    ref = make("eyes");
  let exists = true;
  const load = (id: string) => {
    if (id === p.id) return structuredClone(p);
    if (!exists) throw Error("missing eyes");
    return structuredClone(ref);
  };
  const eye = { width: 2, height: 1, ops: ["grid 0 0 AB"], palette: { A: "ffffff", B: "111111" } };
  editDrawings(ref, { define: { blink: eye } }, load);
  editDrawings(
    p,
    { place: [{ id: "mark", layer: "body", drawing: "blink", source: "eyes", at: [1, 1] }] },
    load,
  );
  const reads = new ReadSession(load);
  const reviews = new Reviews();
  const initial = reads.open(p.id);
  const report = initial.inspect("base");
  reviews.record(report);
  const sample = initial.renderer.frame(initial.p);
  sample.data.fill(0);
  const fresh = reads.open(p.id);
  assert.equal(fresh.renderer.frame(fresh.p).get(1, 1), rgba("ffffff"));
  assert.deepEqual(reviews.missing(fresh.inspect("base")), []);
  assert.throws(() => reads.open(p.id, true).inspect("base"), /depth/);
  editDrawings(ref, { define: { blink: { ...eye, ops: ["grid 0 0 BA"] } } }, load);
  const edited = reads.open(p.id);
  assert.equal(edited.renderer.frame(edited.p).get(1, 1), rgba("111111"));
  assert.deepEqual(reviews.missing(edited.inspect("base")), ["preview", "analysis"]);
  exists = false;
  assert.throws(() => reads.open(p.id).inspect("base"), /missing eyes/);
  exists = true;
  editDrawings(ref, { define: { blink: eye } }, load);
  assert.deepEqual(reviews.missing(reads.open(p.id).inspect("base")), []);
});
test("Frame store respects its byte limit and never exposes mutable cached data", () => {
  const bank = new core.FrameBank(180);
  const f = new Raster(2, 2);
  f.set(0, 0, 123);
  bank.save("a", f, 2, ["p/l"]);
  f.data.fill(0);
  bank.save("b", f, 1, []);
  assert.equal(bank.load("b", f), null);
  assert.deepEqual(bank.load("a", f), { clipped: 2, sources: ["p/l"] });
  assert.equal(f.get(0, 0), 123);
  assert.equal(bank.load("a", new Raster(1, 4)), null);
  bank.release();
  bank.save("a", f, 2, ["p/l"]);
  assert.equal(bank.load("a", f), null);
});
