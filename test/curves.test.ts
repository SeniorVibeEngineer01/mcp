import test from "node:test";
import assert from "node:assert/strict";
import { newProject, animate, validate, projectSchema, type Keys } from "../src/model.js";
import { sample, skeletonPose } from "../src/bones.js";
import { joints } from "../src/limbs.js";
import { capture, transfer } from "../src/library.js";
import { transition } from "../src/transition.js";

function fixture() {
  const p = newProject({
    id: "test",
    width: 64,
    height: 64,
    palette: { A: "fff000" },
    layers: [
      { name: "body", ops: ["box A 20 20 14 12"] },
      { name: "arm", ops: [] },
      { name: "far", ops: [] },
    ],
  });
  p.bones = { body: { pivot: [26, 24], layers: ["body"] } };
  const arm = {
    kind: "arm" as const,
    parent: "body",
    upper: 12,
    lower: 12,
    bend: "right" as const,
    width: 3,
    colors: "AAAA",
  };
  p.rig = { arm: { ...arm, root: [25, 24] }, far: { ...arm, root: [29, 24] } };
  const keys: Keys = {
    bones: {
      body: [
        [0, 0, 0],
        [4, 4, 0],
      ],
    },
    ik: {
      arm: [
        [0, 17, 26, 170],
        [4, 33, 26, -170],
      ],
    },
    fk: {
      far: [
        [0, 0, 20],
        [4, 80, 40],
      ],
    },
    curves: {
      ik: {
        arm: [
          {
            frame: 0,
            via: [
              [17, 38],
              [33, 38],
            ],
          },
          {
            frame: 4,
            via: [
              [33, 14],
              [17, 14],
            ],
          },
        ],
      },
      fk: { far: [{ ease: "step" }, { frame: 0, ease: [0, 0, 1, 0] }] },
      bones: {
        body: [
          {
            frame: 0,
            via: [
              [0, 4],
              [4, 4],
            ],
          },
        ],
      },
    },
  };
  animate(p, "swim", { keys, durations: Array(8).fill(60) });
  return p;
}

test("Cubic paths wrap, IK follows absolute controls, bones follow local curves and FK timing stays independent", () => {
  const p = fixture();
  validate(p, () => p);
  const a = p.animations.swim;
  const mid = joints(p, "swim", 2).limbs.get("arm")!;
  assert.deepEqual(mid.end, [25, 35]);
  assert.equal(mid.angle, 180);
  assert.deepEqual(joints(p, "swim", 6).limbs.get("arm")!.end, [25, 17]);
  assert.deepEqual(skeletonPose(p, a, 2).bones.get("body")!.local, [2, 3, 0]);
  capture(p, "swim", 2, "mid");
  capture(p, "swim", 6, "return");
  assert.deepEqual(p.poses!.mid.fk.far, [10, 23, 0]);
  assert.equal(p.poses!.return.fk.far[0], 80);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(joints(saved, "swim", 2), joints(p, "swim", 2));
  transition(p, "full", { from: "swim", to: "swim", frames: 2, loop: false });
  assert.deepEqual(joints(p, "full", 2).limbs.get("arm")!.end, mid.end);
  assert.equal(p.animations.full.keys!.fk!.far[2][1], 10);
  transfer(p, p, { sourceAnimation: "swim", animation: "copy" });
  assert.deepEqual(p.animations.copy.keys!.curves?.fk, a.keys!.curves?.fk);
  for (let i = 0; i < 8; i++) {
    const before = joints(p, "swim", i),
      after = joints(p, "copy", i);
    for (const k of ["arm", "far"]) assert.deepEqual(before.limbs.get(k)?.end, after.limbs.get(k)?.end);
  }
  validate(p, () => p);
});

test("Time curves are evaluated at elapsed milliseconds and support asymmetric and vertical handles", () => {
  const durations = [20, 80, 60, 40, 40, 80];
  const path = [
    [0, 0, 0],
    [3, 80, 80],
  ];
  const value = sample(durations, 1, path, "step", false, [{ frame: 0, ease: [0, 0, 0, 1] }]);
  // x(t)=t^3 so the first eighth of the time span is the halfway pose.
  assert.deepEqual(value, [40, 40, 0]);
  assert.equal(sample(durations, 2, path, "step", false, [{ ease: "linear" }])[0], 50);
  assert.equal(sample(durations, 4, path, "linear", false, [{ frame: 3, ease: "step" }])[0], 80);
  assert.equal(sample(durations, 0, path, "smooth", false, [{ ease: [0, 1, 0, 1] }])[0], 0);
});

test("Patching timing preserves unrelated paths, changing drivers clears obsolete controls", () => {
  const p = fixture();
  animate(p, "swim", { keys: { curves: { ik: { arm: [] } } } });
  assert.deepEqual(joints(p, "swim", 2).limbs.get("arm")!.end, [25, 26]);
  assert.equal(p.animations.swim.keys!.curves!.fk!.far.length, 2);
  animate(p, "swim", { keys: { ik: { far: [[0, 26, 26]] } } });
  assert.equal(p.animations.swim.keys?.curves?.fk?.far, undefined);
  validate(p, () => p);
  const invalid: NonNullable<Keys["curves"]>[] = [
    { ik: { arm: [{ frame: 1, ease: "linear" as const }] } },
    {
      ik: {
        arm: [
          { frame: 0, ease: "step" as const },
          { frame: 0, ease: "linear" as const },
        ],
      },
    },
    { ik: { missing: [{ ease: "smooth" as const }] } },
    { bones: { body: [{}] } },
    {
      bones: {
        body: [
          {
            via: [
              [1, 2],
              [4, 5],
            ],
          },
        ],
      },
    },
  ];
  for (const curves of invalid) {
    const q = structuredClone(p);
    q.animations.swim.keys!.curves = curves;
    assert.throws(() => validate(q, () => q));
  }
  assert.throws(() =>
    projectSchema.parse({
      ...p,
      animations: {
        swim: { ...p.animations.swim, keys: { curves: { ik: { arm: [{ ease: [0, 0, 2, 1] }] } } } },
      },
    }),
  );
});
