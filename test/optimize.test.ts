import test from "node:test";
import assert from "node:assert/strict";
import { newProject, animate, validate, projectSchema, type Project } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { motion } from "../src/motion.js";
import { joints } from "../src/limbs.js";
import { optimizeMotion } from "../src/optimize.js";
import { profiles, safeContacts, searchPaths } from "../src/motion-search.js";
import { points } from "../src/collision.js";
import { spatialReview } from "../src/spatial-review.js";
import { motionTool } from "../src/optimize-tool.js";
import { Store } from "../src/store.js";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function character() {
  const p: Project = newProject({
    id: "nova",
    width: 40,
    height: 40,
    palette: { A: "130c21", B: "884346", C: "ffcaa1", D: "fff1df" },
    layers: [
      { name: "body", ops: ["box B 14 9 10 14"] },
      { name: "arm", ops: [] },
      { name: "leg", ops: [] },
      { name: "item", ops: ["dot B 29 16"], pivot: [29, 16], onlyIn: ["held"] },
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
  return p;
}
const durations = [120, 80, 70, 80, 60, 90, 120],
  pts = [26, 27, 28, 32, 28, 27, 26],
  ik = pts.map((x, i) => [i, x, 16]),
  ik3 = ik.map((row) => [...row, 0]);

function spatial() {
  const p = character();
  animate(p, "jab", { durations, keys: { ik3: { arm: ik3 } } });
  return p;
}
function state(p: Project) {
  return spatialReview(
    p,
    durations.map((_, i) => joints(p, "jab", i)),
    durations,
  );
}
test("A preview is read-only, rejects stale picks and preserves both the chosen and best clip beyond undo", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pixel-polish-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(root);
  store.create(spatial());
  const run = motionTool(store),
    args = { project: "nova", animation: "jab" },
    search = { ...args, maxCandidates: 110 };
  const initial = store.load("nova"),
    path = join(root, "nova.json"),
    bytes = readFileSync(path);
  const proposal = run(search).data;
  assert.ok("variants" in proposal && proposal.variants.length >= 2);
  assert.deepEqual(readFileSync(path), bytes);
  assert.throws(() => store.previous("nova"));
  store.change("nova", (p) => animate(p, "blink", { durations: [40] }));
  assert.throws(() => run({ ...args, apply: proposal.variants[0].id }), /changed/);
  assert.throws(() => run({ ...args, apply: proposal.variants[0].id, previewOnly: true }));
  const fresh = run(search).data;
  assert.ok("variants" in fresh);
  assert.throws(() => run({ ...args, apply: proposal.variants[0].id }), /Unknown candidate/);
  const saved = run({ ...args, apply: fresh.variants[1].id }).data;
  assert.ok("versions" in saved && saved.versions && !Array.isArray(saved.versions));
  const versions = saved.versions;
  assert.notEqual(versions.selected, versions.recommended);
  const chosen = store.load("nova").animations.jab;
  assert.notDeepEqual(chosen, initial.animations.jab);
  assert.deepEqual(store.previous("nova").animations.jab, initial.animations.jab);
  for (let i = 0; i < 22; i++) store.change("nova", (p) => animate(p, "blink", { durations: [50 + i * 10] }));
  const restart = motionTool(new Store(root));
  restart({ ...args, restore: versions.original });
  assert.deepEqual(store.load("nova").animations.jab, initial.animations.jab);
  assert.deepEqual(store.load("nova").animations.blink.durations, [260]);
  restart({ ...args, restore: versions.recommended! });
  assert.notDeepEqual(store.load("nova").animations.jab, chosen);
  restart({ ...args, restore: versions.selected });
  assert.deepEqual(store.load("nova").animations.jab, chosen);
  assert.throws(() => restart({ ...args, restore: "../nova" }));
});
test("Immediate save applies exactly the top proposal and leaves a locked clip untouched", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pixel-polish-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(root);
  store.create(spatial());
  const run = motionTool(store),
    args = { project: "nova", animation: "jab", maxCandidates: 100, previewOnly: false };
  const initial = store.load("nova");
  const locked = run({ ...args, protectFrames: [1, 2, 3, 4, 5] }).data;
  assert.equal(locked.saved, false);
  assert.deepEqual(store.load("nova"), initial);
  assert.throws(() => store.previous("nova"));
  const preview = run({ ...args, previewOnly: true }).data;
  const result = run(args).data;
  assert.ok("recommended" in preview && "recommended" in result && result.saved);
  assert.equal(result.recommended, preview.recommended);
  assert.equal(result.comparison?.changedPixels, preview.variants[0].changedPixels);
  assert.equal(result.versions?.selected, result.versions?.recommended);
  assert.deepEqual(store.previous("nova"), initial);
  assert.throws(
    () => run({ project: "nova", animation: "jab", apply: preview.recommended }),
    /Unknown candidate/,
  );
});

test("Spatial search repairs a wrist and both neighboring steps, keeps poses and does not change the source", () => {
  const p = spatial(),
    copy = structuredClone(p),
    r = new Renderer(() => p);
  const input = { limbs: ["arm"], protectFrames: [1, 5], maxCandidates: 100 };
  const result = optimizeMotion(r, p, "jab", input);
  assert.deepEqual(p, copy);
  assert.ok(result.data.tested <= 100 && result.projects.length > 0 && result.projects.length <= 3);
  assert.deepEqual(result.data.protectedFrames, [0, 1, 5, 6]);
  assert.ok(result.data.original.jumps > 0);
  assert.equal(result.data.variants[0].metrics.jumps, 0);
  assert.equal(result.data.variants[0].metrics.unreachable, 0);
  assert.deepEqual(motion(r, p, "jab")!.optimization!.limbs, ["arm"]);
  const previous: Project[] = [];
  for (const q of result.projects) {
    validate(projectSchema.parse(q), () => q);
    assert.ok(safeContacts(state(p), state(q)));
    assert.deepEqual(q.animations.jab.durations, durations);
    assert.deepEqual(q.rig, p.rig);
    for (const i of [0, 1, 5, 6]) {
      assert.deepEqual(r.frame(p, "jab", i).data, r.frame(q, "jab", i).data);
      const old = points(joints(p, "jab", i).limbs.get("arm")!),
        next = points(joints(q, "jab", i).limbs.get("arm")!);
      assert.deepEqual(old[0], next[0]);
      assert.deepEqual(old[2], next[2]);
      assert.ok(Math.hypot(...old[1].map((v, j) => v - next[1][j])) <= 1 / 16);
    }
    for (const peer of previous)
      assert.notDeepEqual(
        r.all(q, "jab").map((f) => f.data),
        r.all(peer, "jab").map((f) => f.data),
      );
    previous.push(q);
  }
  assert.deepEqual(result.projects, optimizeMotion(r, p, "jab", input).projects);
});

test("Planar IK, targets and FK keep their driver and optional grip angle in every proposal", () => {
  for (const kind of ["ik", "fk", "targets"] as const) {
    const p = character();
    const path =
      kind === "fk" ? ik.map(([i]) => [i, -40, i === 3 ? 181 : 146, 24]) : ik.map((v) => [...v, 24]);
    animate(p, "jab", {
      durations,
      ...(kind === "targets"
        ? { targets: { arm: path.map((v) => v.slice(1)) } }
        : { keys: { [kind]: { arm: path } } }),
    });
    const result = optimizeMotion(new Renderer(() => p), p, "jab", { maxCandidates: 80 });
    assert.ok(result.projects.length, kind);
    const a = result.projects[0].animations.jab;
    assert.ok((kind === "targets" ? a.targets!.arm : a.keys![kind]!.arm).every((v) => v.at(-1) === 24));
    assert.equal(result.data.variants[0].metrics.limited, 0);
    assert.equal(result.data.variants[0].metrics.unreachable, 0);
  }
});

test("No edit of a held grip, protected poses or a different limb's foot, including wrapped locks", () => {
  const p = spatial(),
    r = new Renderer(() => p);
  p.rig!.arm.held = "item";
  animate(p, "held", { durations, keys: { ik3: { arm: ik3 } } });
  assert.equal(optimizeMotion(r, p, "held").data.stop, "locked");
  animate(p, "jab", {
    ground: { y: 34, advanceX: 0 },
    keys: { ik: { leg: [[0, 19, 33]] }, locks: { leg: [{ start: 4, end: 2, x: 19 }] } },
  });
  validate(projectSchema.parse(p), () => p);
  const result = optimizeMotion(r, p, "jab", { limbs: ["arm"], profile: "locomotion", maxCandidates: 75 });
  assert.ok(result.projects.length);
  for (const q of result.projects) {
    for (const i of durations.keys())
      assert.deepEqual(joints(q, "jab", i).limbs.get("leg"), joints(p, "jab", i).limbs.get("leg"));
    assert.deepEqual(motion(r, p, "jab")!.limbs.leg.contacts, motion(r, q, "jab")!.limbs.leg.contacts);
  }
});

test("A spatial detour clears a body volume without moving or shrinking the obstacle", () => {
  const p = character();
  p.rig!.arm.width = 2;
  p.volumes = { chest: { a: [24, 16, 0], radius: 0.4 } };
  animate(p, "jab", {
    durations,
    keys: { ik3: { arm: [-5, -4, -2, 0, -2, -4, -5].map((z, i) => [i, 24, 16, z]) } },
  });
  const result = optimizeMotion(new Renderer(() => p), p, "jab", { maxCandidates: 90 });
  assert.equal(result.data.original.collisions, 1);
  assert.equal(result.data.variants[0].metrics.collisions, 0);
  assert.deepEqual(result.projects[0].volumes, p.volumes);
  assert.ok(result.data.problemFrames.includes(3));
  assert.equal(safeContacts(state(result.projects[0]), state(p)), false);
});

test("An airborne leg can change while its exact takeoff and landing stay anchored", () => {
  const p = character(),
    r = new Renderer(() => p);
  animate(p, "jump", {
    durations,
    ground: { y: 34, advanceX: 0 },
    keys: { ik: { leg: [33, 33, 30, 5, 30, 33, 33].map((y, i) => [i, 19, y]) } },
  });
  const result = optimizeMotion(r, p, "jump", { maxCandidates: 90 });
  assert.deepEqual(result.data.protectedFrames, [0, 1, 5, 6]);
  assert.equal(result.data.variants[0].metrics.unreachable, 0);
  for (const q of result.projects) {
    const m = motion(r, q, "jump")!;
    assert.deepEqual(m.limbs.leg.contacts, [0, 1, 5, 6]);
    assert.deepEqual(m.airborne, [2, 3, 4]);
    for (const i of result.data.protectedFrames)
      assert.deepEqual(r.frame(p, "jump", i).data, r.frame(q, "jump", i).data);
  }
});

test("An authored action window and poses stay fixed, including in a fully locked timeline", () => {
  const p = spatial();
  p.animations.jab.action = { start: 1, contact: 3, follow: 4, recovery: 5, end: 6 };
  p.animations.jab.posePlan = {
    stage: "tween",
    main: [
      { frame: 2, pose: "first" },
      { frame: 5, pose: "last" },
    ],
    breakdowns: [],
  };
  const result = optimizeMotion(new Renderer(() => p), p, "jab", {});
  assert.deepEqual(result.data.protectedFrames, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(result.data.tested, 0);
  assert.equal(result.data.stop, "locked");
  assert.deepEqual(result.projects, []);
});
test("Profiles honor search budgets, reject invalid requests and never propose an identical held pose", () => {
  const p = spatial(),
    r = new Renderer(() => p);
  for (const profile of Object.keys(profiles) as (keyof typeof profiles)[]) {
    const result = optimizeMotion(r, p, "jab", { profile, maxCandidates: 1, variants: 1 });
    assert.equal(result.data.tested, 1);
    assert.equal(result.data.stop, "candidates");
  }
  const expired = searchPaths(p, "jab", motion(r, p, "jab")!, {}, -1);
  assert.equal(expired.stop, "time");
  assert.equal(expired.tested, 0);
  for (const bad of [
    { protectFrames: [7] },
    { limbs: ["leg"] },
    { limbs: ["arm", "arm"] },
    { variants: 4 },
    { maxCandidates: 0 },
    { maxMs: -1 },
  ]) {
    assert.throws(() => optimizeMotion(r, p, "jab", bad));
  }
  assert.throws(() => optimizeMotion(r, p, "base"));
  animate(p, "still", { durations, keys: { ik3: { arm: [[0, 26, 16, 0]] } } });
  assert.equal(optimizeMotion(r, p, "still").projects.length, 0);
});
