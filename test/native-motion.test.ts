import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, projectSchema, validate, type Project } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { optimizeMotion } from "../src/optimize.js";
import { motion } from "../src/motion.js";
import { searchPaths, type SearchOptions } from "../src/motion-search.js";
import { motionAddon } from "../src/native-motion.js";
import { core } from "../src/core.js";

test("Velocity cost ignores socket travel, respects variable time and breaks at hidden frames", () => {
  const samples = new Float64Array(
    [0, 1, 1].flatMap((step, i) => {
      const root = 11 * i;
      return [root, 0, 0, root, 2, 0, root + step, 4, 0];
    }),
  );
  const score = () => core.motionCost(samples, undefined, [40, 80, 80], [1], 1, 0);
  // Relative horizontal velocities are -1, 2 and 0 per 80 ms.
  assert.equal(score().total, 9 + 4 + 1);
  assert.deepEqual(score().rough[0], [0, 0, 9]);
  samples[9] = NaN;
  assert.equal(score().total, 0);
  assert.throws(() => core.motionCost(samples.subarray(1), undefined, [40, 80, 80], [1], 1, 0), /tracks/);
});

function fixture() {
  const p: Project = newProject({
    id: "motion",
    width: 40,
    height: 40,
    palette: { A: "29193e", B: "884346", C: "ffcaa1", D: "fff1df" },
    layers: [
      { name: "body", ops: ["box B 14 9 10 14"] },
      { name: "arm", ops: [] },
      { name: "leg", ops: [] },
    ],
  });
  p.rig = {
    arm: {
      kind: "arm",
      root: [18, 16],
      upper: 7,
      lower: 6,
      width: 3,
      colors: "ABCD",
      parent: "body",
      bend: "right",
      pole: [0, 1, 0],
    },
    leg: {
      kind: "leg",
      root: [19, 21],
      upper: 7,
      lower: 7,
      width: 3,
      colors: "ABCD",
      parent: "body",
      bend: "left",
    },
  };
  animate(p, "jab", {
    durations: [120, 80, 70, 80, 60, 90, 120],
    keys: { ik3: { arm: [26, 27, 28, 32, 28, 27, 26].map((x, i) => [i, x, 16, 0]) } },
  });
  return p;
}

function withBackend<T>(mode: string, fn: () => T) {
  const old = process.env.PIXELART_MOTION;
  process.env.PIXELART_MOTION = mode;
  try {
    return fn();
  } finally {
    if (old === undefined) delete process.env.PIXELART_MOTION;
    else process.env.PIXELART_MOTION = old;
  }
}

function compare(p: Project, options: SearchOptions = {}) {
  validate(projectSchema.parse(p), () => p);
  const r = new Renderer(() => p),
    base = motion(r, p, "jab")!;
  const search = (backend: string) =>
    withBackend(backend, () => {
      const result = searchPaths(
        p,
        "jab",
        base,
        { maxCandidates: 90, ...options },
        performance.now() + 25000,
      );
      assert.equal(result.backend, backend);
      const { tested, refined, stop, shortlist } = result;
      return { tested, refined, stop, shortlist: [...shortlist] };
    });
  const expected = search("typescript"),
    actual = search("rust");
  assert.deepEqual(actual, expected);
  return actual;
}

test("Native search reproduces ranked poses and all protected pixels with deterministic parallel trials", () => {
  const p = fixture(),
    before = structuredClone(p);
  const input = { protectFrames: [1, 5], maxCandidates: 220 };
  const result = compare(p, input);
  assert.ok(result.shortlist.length);
  assert.deepEqual(result, compare(p, input));
  const r = new Renderer(() => p);
  const run = (mode: string) => withBackend(mode, () => optimizeMotion(r, p, "jab", input));
  const js = run("typescript"),
    native = run("auto");
  assert.equal(native.data.backend, "rust");
  assert.ok(native.projects.length);
  assert.deepEqual(native.projects, js.projects);
  assert.deepEqual(native.data.variants, js.data.variants);
  assert.equal(native.data.variants[0].metrics.jumps, 0);
  assert.deepEqual(p, before);
});

test("Spatial search handles sparse paths, variable durations and body collisions", () => {
  const p = fixture();
  p.rig!.arm.width = 2;
  p.volumes = { chest: { a: [24, 16, 0], radius: 0.4 } };
  const keys = p.animations.jab.keys!;
  keys.ik3!.arm = [-5, -4, -2, 0, -2, -4, -5].map((z, i) => [i, 24, 16, z]);
  const result = compare(p);
  assert.ok(result.shortlist.some((t) => t.defects === 0));
  keys.ik3!.arm = [
    [0, 24, 16, -5],
    [3, 24, 16, 0],
    [5, 26, 17, 3],
  ];
  for (const interpolation of ["smooth", "linear", "step"] as const) {
    keys.interpolation = interpolation;
    assert.ok(compare(p, { maxCandidates: 50 }).tested > 0);
  }
});

test("Rank accounting survives two active chains, locks, soft reach and excluded volumes", () => {
  const p = fixture();
  p.rig!.arm.softness = 1;
  p.volumes = { chest: { a: [21, 14, 0], b: [21, 20, 1], radius: 2, exclude: ["leg"] } };
  animate(p, "jab", {
    ground: { y: 34, advanceX: 0 },
    keys: {
      ik3: { leg: [33, 33, 30, 27, 30, 33, 33].map((y, i) => [i, 19, y, 1]) },
      locks: { leg: [{ start: 5, end: 1, x: 19 }] },
    },
  });
  for (const profile of ["preserve", "smooth", "dynamic", "locomotion", "loop"] as const) {
    const result = compare(p, { maxCandidates: 55, profile });
    assert.ok(result.tested <= 55);
  }
});

test("The portable backend remains selectable and planar tracks never require Rust", () => {
  const p = fixture(),
    r = new Renderer(() => p);
  const run = () => optimizeMotion(r, p, "jab", { maxCandidates: 12 }).data.backend;
  assert.equal(withBackend("typescript", run), "typescript");
  animate(p, "jab", {
    keys: {
      ik: {
        arm: [
          [0, 26, 16],
          [3, 32, 16],
        ],
      },
    },
  });
  assert.equal(withBackend("auto", run), "typescript");
});

test("Native entry point rejects invalid input and a valid request still works afterwards", () => {
  const core = motionAddon();
  assert.throws(() => core.searchMotion("not-json"));
  assert.throws(() => core.searchMotion("{}"));
  assert.equal(compare(fixture(), { maxCandidates: 1 }).tested, 1);
});
