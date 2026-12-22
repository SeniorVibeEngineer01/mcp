import { test } from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, validate } from "../src/model.js";
import { sheetOptions, modelSheet } from "../src/sheets.js";
import { rgba } from "../src/pixels.js";

function fixture() {
  const p = newProject({
    id: "scout",
    width: 8,
    height: 8,
    palette: { A: "ffdcae" },
    layers: [{ name: "shoe", ops: ["dot A 1 4"] }],
  });
  animate(p, "left", {
    durations: [100, 300],
    tracks: {
      shoe: [
        [0, 0],
        [1, 0],
      ],
    },
    ground: { y: 4 },
  });
  animate(p, "front", { durations: [100, 100, 100, 100] });
  return p;
}
test("a model sheet samples real elapsed phases, offsets opposite steps and aligns mirrored anchors", () => {
  const p = fixture(),
    other = fixture();
  other.id = "buddy";
  const opts = sheetOptions.parse({
    sheet: "walk",
    exportSheet: true,
    views: [
      { direction: "left", animation: "left", anchor: [1, 4] },
      { direction: "right", animation: "left", anchor: [1, 4], flip: true },
      { direction: "front", project: "buddy", animation: "front", phase: -0.5 },
    ],
  });
  const { data, atlas } = modelSheet(p, opts, () => other);
  assert.deepEqual(
    data.rows.map((row) => row.cells.map((c) => c.frame)),
    [
      [0, 1, 1, 1],
      [0, 1, 1, 1],
      [2, 3, 0, 1],
    ],
  );
  assert.deepEqual(data.rows[0].cells[1].bounds, [1, 0, 1, 0]);
  assert.deepEqual(data.rows[1].cells[1].bounds, [-1, 0, -1, 0]);
  const [x, y] = data.anchor,
    [w, h] = data.cell;
  assert.equal(atlas!.get(x, y), rgba("ffdcae"));
  assert.equal(atlas!.get(x - 1 + w, y + h), rgba("ffdcae"));
  assert.equal(atlas!.data.filter((v) => v !== 0).length, 12);
  p.sheets = { walk: opts.views! };
  validate(p, () => other);
  const read = modelSheet(p, { sheet: "walk", mode: "silhouette" }, () => other);
  assert.deepEqual(read.data, data);
  assert.ok(!read.atlas);
});
test("reject repeated directions, invalid anchors and stale source clips", () => {
  const p = fixture(),
    view = { direction: "front", animation: "front" },
    other = { ...view, direction: "back" };
  const inspect = (views: unknown[]) => modelSheet(p, sheetOptions.parse({ sheet: "walk", views }), () => p);
  assert.throws(() => inspect([view, view]), /Duplicate/);
  assert.throws(() => inspect([view, { ...other, anchor: [8, 3] }]), /Anchor/);
  assert.throws(() => inspect([view, { ...other, animation: "lost" }]), /Missing view/);
  assert.throws(() => sheetOptions.parse({ sheet: "walk", phases: [1] }));
});
