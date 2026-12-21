import assert from "node:assert/strict";
import test from "node:test";
import { sample } from "../src/bones.js";
import { joints, forward, solve } from "../src/limbs.js";
import { motion } from "../src/motion.js";
import { Renderer } from "../src/render.js";
import { animate, newProject, validate, projectSchema, type Project } from "../src/model.js";
import { rgba } from "../src/pixels.js";
import { capture, compact, compressTargets, insertPoses, transfer } from "../src/library.js";
import { gait } from "../src/gait.js";

function puppet(): Project {
  const p = newProject({
    id: "puppet",
    width: 48,
    height: 48,
    palette: { A: "272341", B: "b75139", C: "ffc867", D: "fff1bd" },
    layers: [
      { name: "trunk", ops: ["box B 18 12 7 11"] },
      { name: "head", ops: ["box C 19 8 5 5"] },
      { name: "hair", ops: ["dot D 21 9 21 10"] },
      { name: "foot", ops: [] },
      { name: "hand", ops: [] },
    ],
  });
  p.bones = {
    root: { pivot: [21, 21] },
    chest: { pivot: [21, 21], parent: "root", layers: ["trunk"] },
    neck: { pivot: [21, 12], parent: "chest", layers: ["head"] },
    braid: { pivot: [21, 9], parent: "neck", layers: ["hair"], lag: 1 },
  };
  const base = { parent: "trunk", width: 3, colors: "ABCD", upper: 6, lower: 6 };
  p.rig = {
    foot: { ...base, kind: "leg", root: [21, 21], bend: "right", tip: "AAA/ABC/AAA" },
    hand: { ...base, kind: "arm", root: [21, 15], bend: "left" },
  };
  p.animations.base.targets = { foot: [[21, 32]], hand: [[23, 25]] };
  return p;
}

test("uneven timing, shortest arc and sparse keys interpolate across the loop", () => {
  const d = [20, 60, 40, 40],
    k = [
      [0, 0, 0, 170],
      [2, 8, 4, -170],
    ];
  assert.deepEqual(sample(d, 1, k), [2, 1, 175]);
  assert.deepEqual(sample(d, 3, k), [4, 2, -180]);
  assert.deepEqual(sample(d, 1, k, "step"), [0, 0, 170]);
  assert.equal(sample(d, 1, k, "smooth")[0], 1);
  assert.deepEqual(
    sample(d, 0, [
      [1, 6, 9],
      [3, 0, 0],
    ]),
    [4, 6, 0],
  );
  assert.deepEqual(sample(d, 0, [[2, 1, 2]]), [1, 2, 0]);
});

test("nested bones transform their layers and shoulders, secondary motion keeps its pivot attached", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  const pristine = r.frame(p).data;
  animate(p, "turn", {
    durations: [80, 80],
    keys: {
      bones: {
        root: [[0, 1, 0]],
        chest: [
          [0, 0, 0, 0],
          [1, 0, 0, 90],
        ],
      },
    },
  });
  validate(p, () => p);
  const pose = joints(p, "turn", 1);
  assert.deepEqual(pose.bones.get("neck")!.origin, [31, 21]);
  assert.deepEqual(pose.bones.get("braid")!.origin, [34, 21]);
  assert.equal(pose.bones.get("braid")!.angle, 0);
  assert.equal(pose.bones.get("neck")!.angle, 90);
  assert.equal(pose.bones.get("braid")!.angle, joints(p, "turn", 0).bones.get("neck")!.angle);
  assert.deepEqual(pose.limbs.get("hand")!.root, [28, 21]);
  assert.equal(r.frame(p, "turn", 1, "hair").get(34, 22), rgba(p.palette.D));
  assert.deepEqual(r.frame(p).data, pristine);
  assert.deepEqual(motion(r, p, "turn")!.limbs.hand.detached, []);
});

test("local FK, constrained IK, held angles and bone limits work in the same frame", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  p.bones!.chest.limit = [-15, 15];
  p.rig!.hand.swing = [-40, 40];
  p.rig!.hand.flex = [15, 90];
  p.rig!.foot.flex = [50, 150];
  animate(p, "limits", {
    durations: [80],
    keys: {
      bones: { chest: [[0, 0, 0, 45]] },
      fk: { hand: [[0, -65, 120, 14]] },
      ik: { foot: [[0, 21, 33]] },
    },
  });
  validate(p, () => p);
  const state = joints(p, "limits", 0),
    hand = state.limbs.get("hand")!;
  assert.equal(hand.angle, 14);
  assert.equal(hand.fk, true);
  assert.deepEqual(hand.end, forward(hand.root, [-40, 90], p.rig!.hand, 15).end);
  const analysis = motion(r, p, "limits")!;
  assert.deepEqual(analysis.boneLimits, { chest: [0] });
  assert.deepEqual(analysis.limbs.hand.limited, [0]);
  assert.deepEqual(analysis.limbs.foot.limited, [0]);
  assert.deepEqual(analysis.limbs.foot.unreachable, []);
  animate(p, "limits", { keys: { ik: { hand: [[0, 26, 24]] } } });
  assert.equal(p.animations.limits.keys!.fk?.hand, undefined);
  assert.ok(p.animations.limits.keys!.ik?.foot);
  assert.equal(p.animations.limits.keys!.bones!.chest.length, 1);
});

test("foot planting across frame zero compensates forward travel and reports an unreachable stance", () => {
  const p = puppet(),
    r = new Renderer(() => p);
  animate(p, "step", {
    durations: [90, 90, 90, 90],
    ground: { y: 33, advanceX: 2 },
    keys: { ik: { foot: [[0, 21, 29]] }, locks: { foot: [{ start: 3, end: 1, x: 23 }] } },
  });
  validate(p, () => p);
  const report = motion(r, p, "step")!;
  assert.deepEqual(report.limbs.foot.contacts, [0, 1, 3]);
  assert.deepEqual(report.limbs.foot.slip, []);
  assert.deepEqual(report.limbs.foot.lockMiss, []);
  assert.deepEqual(
    [3, 0, 1].map((i) => joints(p, "step", i).limbs.get("foot")!.end[0]),
    [23, 21, 19],
  );
  animate(p, "step", { keys: { locks: { foot: [{ start: 0, end: 0, x: 42 }] } } });
  const broken = motion(r, p, "step")!;
  assert.deepEqual(broken.limbs.foot.lockMiss, [0]);
  assert.deepEqual(broken.limbs.foot.unreachable, [0]);
  assert.ok(!broken.suggestions?.some((s) => s.limb === "foot" && s.frame === 0));
});

test("invalid skeletons, conflicting tracks and overlapping locks are rejected", () => {
  const p = puppet(),
    check = () => validate(p, () => p);
  p.bones!.root.parent = "neck";
  assert.throws(check, /cycle/);
  delete p.bones!.root.parent;
  p.bones!.root.layers = ["head"];
  assert.throws(check, /driver/);
  delete p.bones!.root.layers;
  p.rig!.hand.flex = [90, 30];
  assert.throws(check, /angle range/);
  delete p.rig!.hand.flex;
  animate(p, "test", {
    durations: [80, 80],
    keys: {
      bones: {
        neck: [
          [1, 0, 0],
          [1, 0, 0],
        ],
      },
    },
  });
  assert.throws(check, /increase/);
  animate(p, "test", { durations: [80, 80], keys: {}, tracks: { head: [[0, 0]] } }, true);
  assert.throws(check, /bound layer/);
  animate(
    p,
    "test",
    {
      durations: [80, 80],
      keys: {
        locks: {
          foot: [
            { start: 1, end: 0, x: 21 },
            { start: 0, end: 0, x: 21 },
          ],
        },
      },
      ground: { y: 33 },
    },
    true,
  );
  assert.throws(check, /Overlapping/);
  animate(p, "test", { durations: [90], keys: { bones: { ghost: [[0, 0, 0]] } } }, true);
  assert.throws(check, /Unknown bones/);
});

test("FK and IK agree for both bend directions and rotated parents up to pixel rounding", () => {
  for (const bend of ["left", "right"] as const)
    for (let a = -120; a <= 120; a += 10)
      for (let b = 5; b <= 145; b += 10) {
        const chain = { bend, upper: 9, lower: 7 },
          fk = forward([20, 20], [a, b], chain, 15);
        const ik = solve([20, 20], fk.end, chain, 15);
        assert.ok(ik.miss < 1);
        assert.ok(Math.hypot(fk.end[0] - ik.end[0], fk.end[1] - ik.end[1]) <= 1);
      }
});

test("pose library stamps snapshots, supports clip updates and rejects conflicting pose definitions", () => {
  const p = puppet();
  animate(p, "lift", {
    durations: [50, 90],
    keys: {
      bones: { root: [[0, 1, -1, 0]] },
      fk: {
        hand: [
          [0, -35, 60],
          [1, -10, 90],
        ],
      },
      ik: {
        foot: [
          [0, 20, 30],
          [1, 22, 30],
        ],
      },
    },
  });
  capture(p, "lift", 0, "raise");
  capture(p, "lift", 1, "drop");
  assert.throws(() => capture(p, "lift", 0, "drop"), /already/);
  assert.throws(() => insertPoses(p, "test", [{ frame: 0, pose: "missing" }]), /Unknown/);
  animate(p, "again", {
    durations: [50, 90],
    keys: insertPoses(p, "again", [
      { frame: 0, pose: "raise" },
      { frame: 1, pose: "drop" },
    ]),
  });
  const r = new Renderer(() => p);
  assert.deepEqual(r.all(p, "again"), r.all(p, "lift"));
  const saved = structuredClone(p.animations.again);
  capture(p, "lift", 0, "drop", true);
  assert.deepEqual(p.animations.again, saved);
  animate(p, "again", { keys: insertPoses(p, "again", [{ frame: 1, pose: "drop" }]) });
  assert.equal(p.animations.again.keys!.fk!.hand.length, 2);
  assert.deepEqual(r.frame(p, "again", 1).data, r.frame(p, "lift", 0).data);
});

test("rest, FK and IK poses combine in either order and explicit limb curves take priority", () => {
  const p = puppet();
  capture(p, "base", 0, "rest");
  animate(p, "wave", {
    durations: [90, 90, 90],
    keys: {
      fk: {
        hand: [
          [0, -30, 45],
          [2, -60, 75],
        ],
      },
      bones: {
        chest: [
          [0, 0, 0, -15],
          [2, 0, 0, 15],
        ],
      },
    },
  });
  capture(p, "wave", 2, "up");
  const raised = joints(p, "wave", 2).limbs.get("hand")!.end;
  for (const stamps of [
    [
      { frame: 0, pose: "up" },
      { frame: 2, pose: "rest" },
    ],
    [
      { frame: 2, pose: "rest" },
      { frame: 0, pose: "up" },
    ],
  ]) {
    animate(p, "combo", { durations: [90, 90, 90], keys: insertPoses(p, "combo", stamps, {}, true) }, true);
    validate(p, () => p);
    assert.deepEqual(joints(p, "combo", 0).limbs.get("hand")!.end, raised);
    assert.deepEqual(joints(p, "combo", 2).limbs.get("hand")!.end, [23, 25]);
    assert.equal(joints(p, "combo", 2).bones.get("chest")!.angle, 0);
    const fk = { hand: [[0, 0, 10]] };
    animate(p, "combo", { keys: insertPoses(p, "combo", stamps, { fk }) });
    assert.deepEqual(p.animations.combo.keys!.fk, fk);
    assert.equal(p.animations.combo.keys!.ik?.hand, undefined);
  }
  animate(p, "wave", { keys: insertPoses(p, "wave", [{ frame: 1, pose: "rest" }]) });
  assert.equal(p.animations.wave.keys!.ik!.hand.length, 3);
  assert.deepEqual(joints(p, "wave", 2).limbs.get("hand")!.end, raised);
  const simple = puppet();
  delete simple.rig;
  delete simple.animations.base.targets;
  capture(simple, "base", 0, "neutral");
  assert.deepEqual(simple.poses!.neutral.bones.chest, [0, 0, 0]);
});

test("retarget respects new bone names, scale, unequal limb lengths and locked ground contacts", () => {
  const p = puppet(),
    dst = puppet();
  dst.id = "smaller";
  dst.bones!.hips = dst.bones!.root;
  delete dst.bones!.root;
  dst.bones!.chest.parent = "hips";
  dst.rig!.foot.upper = 4;
  dst.rig!.foot.lower = 4;
  dst.rig!.hand.upper = 4;
  animate(p, "walk", {
    durations: [80, 70, 80, 70],
    keys: {
      bones: {
        root: [
          [0, 0, 0],
          [2, 0, -2],
        ],
      },
      fk: {
        hand: [
          [0, 20, 50],
          [2, -10, 25],
        ],
      },
      ik: {
        foot: [
          [0, 23, 32],
          [1, 21, 32],
          [2, 19, 28],
          [3, 22, 28],
        ],
      },
      locks: { foot: [{ start: 0, end: 1, x: 23 }] },
    },
    ground: { y: 33, advanceX: 2 },
  });
  const original = structuredClone(p);
  const options = { sourceAnimation: "walk", animation: "short", scale: 0.5, ground: { y: 29, advanceX: 1 } };
  assert.throws(() => transfer(p, dst, options), /destination bone/);
  transfer(p, dst, { ...options, boneMap: { root: "hips" } });
  validate(dst, () => p);
  assert.deepEqual(p, original);
  assert.deepEqual(dst.animations.short.keys?.bones?.hips, [
    [0, 0, 0, 0],
    [2, 0, -1, 0],
  ]);
  assert.deepEqual(dst.animations.short.keys?.fk?.hand, p.animations.walk.keys!.fk!.hand);
  const stats = motion(new Renderer(() => dst), dst, "short")!;
  assert.deepEqual(stats.limbs.foot.contacts, [0, 1]);
  assert.deepEqual(stats.limbs.foot.slip, []);
  assert.deepEqual(stats.limbs.foot.lockMiss, []);
  assert.deepEqual(stats.limbs.foot.unreachable, []);
  assert.throws(() => transfer(p, dst, options), /replace/);
});

test("compression preserves cyclic timing, late first keys, angles and rendered pixels", () => {
  for (let n = 1; n < 40; n++) {
    const durations = Array.from({ length: n }, (_, i) => 50 + 10 * (i % 3));
    const path = durations.map((_, i) => [Math.round(4 * Math.sin(i / 5)), i % 9, i % 4 === 0 ? -173 : 175]);
    const curve = compact(path, durations);
    for (let i = 0; i < n; i++) assert.ok(sample(durations, i, curve).every((v, j) => v === path[i][j]));
  }
  const p = puppet();
  animate(p, "dense", {
    durations: Array(8).fill(60),
    targets: {
      foot: [
        [19, 32],
        [20, 32],
        [21, 32],
        [22, 32],
        [23, 32],
        [22, 32],
        [21, 32],
        [20, 32],
      ],
      hand: [[23, 25]],
    },
  });
  const r = new Renderer(() => p),
    before = r.all(p, "dense");
  assert.deepEqual(compressTargets(p, "dense"), { original: 9, reduced: 3 });
  assert.equal(p.animations.dense.targets, undefined);
  assert.deepEqual(r.all(p, "dense"), before);
  animate(p, "unsafe", { durations: [90], targets: { foot: [[20, 30]] } });
  assert.throws(() => compressTargets(p, "unsafe"), /change pixels/);
  assert.equal(p.animations.unsafe.keys, undefined);
});

test("compression converts bound canvas tracks to relative bone controls", () => {
  const p = puppet();
  delete p.bones!.braid.lag;
  animate(p, "legacy", {
    durations: [80, 100, 80],
    targets: { foot: [[21, 32]], hand: [[23, 25]] },
    tracks: {
      trunk: [
        [0, 0],
        [1, 1],
        [0, 0],
      ],
      head: [
        [0, 0],
        [1, 0],
        [0, 1],
      ],
      hair: [
        [0, 0],
        [2, 1],
        [0, 1],
      ],
    },
  });
  const before = structuredClone(p);
  compressTargets(p, "legacy");
  validate(projectSchema.parse(p), () => p);
  assert.deepEqual(p.animations.legacy.tracks, {});
  assert.ok(p.animations.legacy.keys!.bones!.neck);
  assert.deepEqual(new Renderer(() => p).all(p, "legacy"), new Renderer(() => before).all(before, "legacy"));
});

test("editable two- and four-leg presets keep planted feet in both directions", () => {
  const p = puppet(),
    legs = ["foot", "far", "back", "backFar"];
  for (const name of legs.slice(1)) {
    p.layers.push({ name, ops: [] });
    p.rig![name] = structuredClone(p.rig!.foot);
    if (name.startsWith("back")) p.rig![name].bend = "left";
  }
  const opts = { root: "root", torso: "chest", groundY: 33, legs: legs.slice(0, 2), arms: ["hand"] };
  for (const action of ["walk", "run", "trot", "jump", "idle"] as const) {
    for (const direction of [1, -1]) {
      const four = action === "trot";
      const names = four ? legs : legs.slice(0, 2);
      gait(p, action, {
        ...opts,
        replace: true,
        action,
        legs: names,
        advanceX: ["idle", "jump"].includes(action) ? 0 : direction,
        frames: 12,
      });
      validate(p, () => p);
      const report = motion(new Renderer(() => p), p, action)!;
      for (const name of names) {
        const stats = report.limbs[name];
        assert.deepEqual(stats.lockMiss, [], action + " " + name);
        assert.deepEqual(stats.unreachable, [], action + " " + name);
        assert.deepEqual(stats.slip, []);
        assert.deepEqual(stats.below, []);
        assert.equal(
          stats.contacts.length,
          action === "run" ? 4 : action === "idle" ? 12 : action === "jump" ? 7 : 6,
        );
      }
      if (four) assert.deepEqual(report.limbs.foot.contacts, report.limbs.backFar.contacts);
      if (action === "run") assert.deepEqual(report.airborne, [4, 5, 10, 11]);
      else if (action === "jump") assert.deepEqual(report.airborne, [4, 5, 6, 7, 8]);
      else assert.deepEqual(report.airborne, []);
    }
  }
  gait(p, "leap", { ...opts, legs, action: "jump", frames: 12 });
  const leap = motion(new Renderer(() => p), p, "leap")!;
  assert.deepEqual(leap.limbs.foot.contacts, [0, 1, 2, 9, 10, 11]);
  assert.deepEqual(leap.limbs.back.contacts, [0, 1, 2, 3, 10, 11]);
  for (const k of legs) {
    assert.deepEqual(leap.limbs[k].unreachable, []);
    assert.deepEqual(leap.limbs[k].lockMiss, []);
  }
  assert.throws(() => gait(p, "error", { ...opts, action: "walk", frames: 7 }), /even/);
  assert.throws(() => gait(p, "error", { ...opts, action: "walk", advanceX: 8 }), /Stride/);
  assert.throws(() => gait(p, "error", { ...opts, action: "trot" }), /four legs/);
  assert.throws(() => gait(p, "error", { ...opts, action: "walk", legs: ["foot", "foot"] }), /Duplicate/);
});
