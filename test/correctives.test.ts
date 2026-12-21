import test from "node:test";
import assert from "node:assert/strict";
import { newProject, animate, validate, projectSchema, type Limb } from "../src/model.js";
import { joints } from "../src/limbs.js";
import { Renderer } from "../src/render.js";
import { rgba } from "../src/pixels.js";
import { inspectClip, Reviews } from "../src/review.js";

function fixture() {
  const p = newProject({
    id: "arm",
    width: 36,
    height: 36,
    palette: { A: "202030", B: "00ff55", C: "ff6600", D: "99aabb" },
    layers: [
      { name: "body", ops: ["box A 15 9 6 6"] },
      { name: "arm", ops: [] },
    ],
  });
  p.bones = { chest: { layers: ["body"], pivot: [18, 12] } };
  p.rig = {
    arm: {
      kind: "arm",
      parent: "body",
      root: [18, 12],
      bend: "right",
      upper: 8,
      lower: 6,
      width: 3,
      colors: "AAAA",
    },
  };
  animate(p, "bend", {
    durations: [50, 50, 50, 50],
    keys: {
      bones: {
        chest: [
          [0, 0, 0],
          [1, 0, 0],
          [2, 0, 0, 90],
          [3, 0, 0],
        ],
      },
      fk: {
        arm: [
          [0, 0, 0],
          [1, 0, 90],
          [2, 0, 90],
          [3, 90, 90],
        ],
      },
    },
  });
  return p;
}

test("Draw corrections on the actual local swing and flex, respecting rotation, erasure, layer cels and review", () => {
  const p = fixture(),
    clean = new Renderer(() => p),
    reviews = new Reviews();
  reviews.record(inspectClip(clean, p, "bend"));
  const before = clean.frame(p, "bend", 0);
  p.rig!.arm.correctives = [
    { flex: [85, 95], swing: [-5, 5], grid: ".../-B./.C.", follow: "upper" },
    { flex: [90, 90], at: "root", grid: "D" },
    { swing: [85, 95], at: "end", grid: "B", offset: [2, 0], follow: "lower" },
  ];
  validate(p, () => p);
  const r = new Renderer(() => p);
  assert.deepEqual(r.frame(p, "bend", 0).data, before.data);
  const one = r.frame(p, "bend", 1, "arm");
  assert.equal(one.get(18, 20), rgba(p.palette.B));
  assert.equal(one.get(17, 20), 0);
  assert.equal(one.get(18, 21), rgba(p.palette.C));
  const two = r.frame(p, "bend", 2);
  assert.equal(two.get(10, 12), rgba(p.palette.B));
  assert.equal(two.get(10, 11), 0);
  assert.equal(two.get(9, 12), rgba(p.palette.C));
  assert.equal(two.get(18, 12), rgba(p.palette.D));
  const three = r.frame(p, "bend", 3);
  assert.notEqual(three.get(10, 12), rgba(p.palette.B));
  const [x, y] = joints(p, "bend", 3).limbs.get("arm")!.end;
  assert.equal(three.get(x - 2, y), rgba(p.palette.B));
  assert.ok(reviews.missing(inspectClip(r, p, "bend")).includes("preview"));
  animate(p, "bend", { layerCels: { arm: { "2": ["dot D 10 12"] } } });
  const q = projectSchema.parse(JSON.parse(JSON.stringify(p)));
  assert.equal(new Renderer(() => q).frame(q, "bend", 2).get(10, 12), rgba(q.palette.D));
});

test("IK corrections are visible on both straight and bent poses and never change solver positions", () => {
  const p = fixture();
  animate(p, "reach", {
    durations: [100, 100],
    targets: {
      arm: [
        [18, 26],
        [12, 20],
      ],
    },
  });
  const before = joints(p, "reach", 1);
  p.rig!.arm.correctives = [
    { flex: [0, 5], grid: "C" },
    { flex: [85, 95], grid: "B" },
  ];
  const r = new Renderer(() => p);
  const [x, y] = before.limbs.get("arm")!.joint;
  assert.equal(r.frame(p, "reach", 0).get(18, 20), rgba(p.palette.C));
  assert.equal(r.frame(p, "reach", 1).get(x, y), rgba(p.palette.B));
  assert.deepEqual(joints(p, "reach", 1), before);
});

test("Malformed or ambiguous patches fail validation before writing or rendering", () => {
  const p = fixture();
  const cases: NonNullable<Limb["correctives"]> = [
    { grid: "A" },
    { flex: [4, 3], grid: "AA" },
    { swing: [0, 360], grid: "A" },
    { flex: [0, 180], grid: "Z" },
    { flex: [0, 180], grid: "AA/A" },
    { flex: [0, 180], grid: "A".repeat(32) },
  ];
  for (const patch of cases) {
    p.rig!.arm.correctives = [patch];
    assert.throws(() => validate(p, () => p));
  }
});
