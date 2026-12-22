import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, projectSchema, validate, type Project } from "../src/model.js";
import { skeletonPose, transform } from "../src/bones.js";
import { bakeSpring } from "../src/spring.js";
import { Renderer } from "../src/render.js";

function fixture(x: number[], times = x.map(() => 80)) {
  const p = newProject({
    id: "scarf",
    width: 48,
    height: 40,
    palette: { A: "d97141", B: "f2ae54" },
    layers: [
      { name: "neck", ops: ["box B 8 6 9 4"] },
      { name: "wool", ops: ["box A 11 8 3 7"] },
      { name: "tip", ops: ["box B 11 14 3 9"] },
    ],
  });
  p.bones = {
    body: { pivot: [12, 8], layers: ["neck"] },
    scarf: { pivot: [12, 8], parent: "body", layers: ["wool"] },
    fringe: { pivot: [12, 14], parent: "scarf", layers: ["tip"] },
    sibling: { pivot: [8, 8], parent: "body" },
  };
  animate(p, "turn", {
    durations: times,
    keys: {
      bones: { body: x.map((dx, i) => [i, dx, 0, 0]), sibling: [[0, 0, 0, -13]] },
    },
  });
  return p;
}
function angles(p: Project, k = "scarf") {
  return p.animations.turn.keys!.bones![k].map((row) => row[3]);
}

test("A moving attachment causes trailing swing and settling while preserving pivots and unrelated keys", () => {
  const p = fixture([0, ...Array(18).fill(5)]);
  const before = structuredClone(p);
  const a = p.animations.turn;
  bakeSpring(p, "turn", { chain: ["scarf", "fringe"], loop: false });
  assert.deepEqual(p.bones, before.bones);
  for (const name of ["body", "sibling"])
    assert.deepEqual(a.keys?.bones?.[name], before.animations.turn.keys?.bones?.[name]);
  const top = angles(p),
    tip = angles(p, "fringe");
  assert.equal(top.length, a.durations.length);
  assert.ok(top[0] === 0 && top[1] > 0 && top.slice(2).some((k) => k < 0) && top.at(-1) === 0);
  assert.notDeepEqual(top, tip);
  for (const [i] of a.durations.entries()) {
    const s = skeletonPose(p, a, i).bones;
    assert.deepEqual(s.get("fringe")!.origin, transform(s.get("scarf")!, p.bones!.fringe.pivot));
  }
  validate(projectSchema.parse(p), () => p);
  const r = new Renderer(() => p);
  assert.notDeepEqual(r.frame(p, "turn", 1).data, r.frame(before, "turn", 1).data);
});

test("Integrating a constant velocity twice at half the timestep gives the same keyed angles", () => {
  for (const damping of [0.4, 1, 1.35]) {
    const a = fixture([0, 6, 6, 6, 6], [100, 100, 100, 100, 100]);
    const b = fixture([0, 3, 6, 6, 6, 6], [50, 50, 100, 100, 100, 100]);
    const options = { chain: ["scarf"], loop: false, damping, maxSwing: 160 };
    bakeSpring(a, "turn", options);
    bakeSpring(b, "turn", options);
    assert.deepEqual(
      angles(a),
      angles(b).filter((_, i) => i !== 1),
    );
  }
});

test("The periodic solution is phase independent with non-uniform timing and real bone limits", () => {
  const x = [0, 2, 6, 4, 0, -2],
    times = [80, 120, 60, 100, 100, 70];
  const shifted = (v: number[]) => [...v.slice(2), ...v.slice(0, 2)];
  const a = fixture(x, times),
    b = fixture(shifted(x), shifted(times));
  for (const p of [a, b]) {
    p.bones!.scarf.limit = [-7, 9];
    const report = bakeSpring(p, "turn", { chain: ["scarf", "fringe"], loop: true });
    assert.ok(report.links.every((link) => link.loopError < 0.00001));
    assert.ok(report.links[0].stops > 0);
    assert.ok(angles(p).every((v) => v >= -7 && v <= 9));
    const poses = angles(p);
    bakeSpring(p, "turn", { chain: ["scarf", "fringe"], rest: [0, 0] });
    assert.deepEqual(angles(p), poses);
  }
  assert.deepEqual(angles(b), shifted(angles(a)));
  assert.deepEqual(angles(b, "fringe"), shifted(angles(a, "fringe")));
});

test("The baked channel compensates shared lag and drag, keeps keyed offsets and rejects bad chains", () => {
  const p = fixture([0, 1, 4, 1, 0]);
  Object.assign(p.bones!.scarf, { lag: 1, drag: 1.75, limit: [-15, 15] });
  animate(p, "turn", {
    keys: {
      bones: {
        scarf: [
          [0, 0, 0, 5],
          [2, 2, 1, -5],
        ],
      },
      curves: { bones: { scarf: [{ ease: "smooth" }] } },
    },
  });
  const a = p.animations.turn;
  const before = a.durations.map((_, i) => skeletonPose(p, a, i).bones.get("scarf")!);
  bakeSpring(p, "turn", { chain: ["scarf"], inertia: 0 });
  assert.equal(a.keys!.curves?.bones?.scarf, undefined);
  before.forEach((v, i) => {
    const after = skeletonPose(p, a, i).bones.get("scarf")!;
    assert.deepEqual(after.origin, v.origin);
    assert.ok(Math.abs(after.angle - v.local[2]) <= 0.500001);
  });
  const snapshot = structuredClone(p);
  for (const opts of [
    { chain: ["body"] },
    { chain: ["missing"] },
    { chain: ["scarf", "sibling"] },
    { chain: ["scarf"], damping: 0 },
    { chain: ["scarf"], rest: [0, 0] },
  ]) {
    assert.throws(() => bakeSpring(p, "turn", opts));
  }
  assert.deepEqual(p, snapshot);
});
