import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { animate, newProject, validate } from "../src/model.js";
import { joints } from "../src/limbs.js";
import { mixClips } from "../src/mix.js";
import { transition } from "../src/transition.js";
import { Store } from "../src/store.js";
import { patchKeys } from "../src/keyframes.js";

function fixture() {
  const p = newProject({
    id: "runner",
    width: 36,
    height: 40,
    palette: { A: "fedcba" },
    layers: [
      { name: "body", ops: ["box A 13 10 5 10"] },
      { name: "arm", ops: [] },
      { name: "foot", ops: [] },
    ],
  });
  const s = { parent: "body", upper: 6, lower: 6, width: 3, colors: "AAAA" };
  p.rig = {
    arm: { ...s, kind: "arm", root: [14, 11], bend: "left" },
    foot: { ...s, kind: "leg", root: [14, 19], bend: "right" },
  };
  p.bones = { hips: { pivot: [14, 19], layers: ["body"] }, shoulder: { pivot: [14, 11], parent: "hips" } };
  for (const n of ["run", "wave"]) {
    animate(p, n, {
      durations: n === "run" ? [50, 50, 50, 50, 50, 50] : [40, 60],
      ground: { y: 30, advanceX: 0 },
      keys: {
        bones: { hips: [[0, n === "run" ? 0 : 1, 0]], shoulder: [[0, 0, 0, n === "run" ? 0 : 30]] },
        ik: { arm: [[0, n === "run" ? 11 : 23, 13]], foot: [[0, 14, 29]] },
        locks: { foot: [{ start: 0, end: n === "run" ? 5 : 1, x: 14 }] },
      },
    });
  }
  return p;
}
test("Overlay rebases an arm at the shoulder, protects hips, preserves all contacts and honors range", () => {
  const p = fixture();
  mixClips(p, "both", {
    base: "run",
    overlay: "wave",
    bones: ["shoulder"],
    limbs: ["arm"],
    start: 1,
    end: 4,
    fade: 1,
  });
  validate(p, () => p);
  assert.equal(p.animations.both.durations.length, 6);
  for (let i = 0; i < 6; i++)
    assert.deepEqual(joints(p, "both", i).limbs.get("foot"), joints(p, "run", i).limbs.get("foot"));
  assert.deepEqual(joints(p, "both", 0).limbs.get("arm")!.end, [11, 13]);
  assert.deepEqual(joints(p, "both", 2).limbs.get("arm")!.end, [22, 13]);
  assert.deepEqual(joints(p, "both", 5).limbs.get("arm")!.end, [11, 13]);
  assert.throws(() => mixClips(p, "bad", { base: "run", overlay: "wave", bones: ["hips"] }), /leg/);
  assert.throws(() => mixClips(p, "bad", { base: "run", overlay: "wave", limbs: ["foot"] }), /locked/);
});
test("Linked graph survives reload, reapplies local edits and aborts conflicting re-timing and cycles", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pixel-linked-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const s = new Store(root);
  s.create(fixture());
  s.change("runner", (p) => mixClips(p, "both", { base: "run", overlay: "wave", limbs: ["arm"] }));
  s.change("runner", (p) => transition(p, "all", { from: "both", to: "run", linked: true, frames: 2 }));
  const local = { channel: "ik" as const, name: "arm", frame: 6, value: [12, 12] };
  s.change("runner", (p) => patchKeys(p, "all", [local]));
  s.change("runner", (p) => patchKeys(p, "wave", [{ ...local, frame: 0, value: [20, 15] }]));
  const current = new Store(root).load("runner");
  assert.deepEqual(joints(current, "all", 0).limbs.get("arm")!.end, [19, 15]);
  assert.deepEqual(joints(current, "all", 6).limbs.get("arm")!.end, [12, 12]);
  assert.throws(
    () => s.change("runner", (p) => animate(p, "run", { durations: Array(8).fill(60) })),
    /conflicts/,
  );
  assert.throws(
    () =>
      s.change("runner", (p) =>
        transition(p, "run", { from: "both", to: "wave", linked: true, frames: 1, replace: true }),
      ),
    /Cyclic/,
  );
  assert.deepEqual(s.load("runner"), current);
  const old = s.undo("runner");
  assert.deepEqual(joints(old, "all", 0).limbs.get("arm")!.end, [22, 13]);
  assert.deepEqual(joints(old, "all", 6).limbs.get("arm")!.end, [12, 12]);
});
