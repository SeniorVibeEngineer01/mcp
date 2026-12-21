import test from "node:test";
import assert from "node:assert/strict";
import { newProject, animate } from "../src/model.js";
import { patchKeys } from "../src/keyframes.js";
test("Local key edits unroll targets, insert in order and reject deleting a final key", () => {
  const p = newProject({ id: "pin", width: 32, height: 32, palette: {} });
  animate(p, "pose", {
    durations: [40, 50, 60],
    keys: {
      bones: {
        root: [
          [0, 1, 2],
          [2, 2, 2],
        ],
      },
    },
    targets: { hand: [[4, 5]] },
  });
  const a = p.animations.pose;
  const key = { channel: "bones" as const, name: "root", frame: 1 };
  patchKeys(p, "pose", [
    { ...key, value: [5, 5] },
    { channel: "targets", name: "hand", frame: 2, value: [3, 3] },
  ]);
  assert.deepEqual(a.targets!.hand, [
    [4, 5],
    [4, 5],
    [3, 3],
  ]);
  assert.deepEqual(a.keys!.bones!.root, [
    [0, 1, 2],
    [1, 5, 5],
    [2, 2, 2],
  ]);
  patchKeys(p, "pose", [
    { ...key, value: null },
    { ...key, frame: 2, value: null },
  ]);
  assert.throws(() => patchKeys(p, "pose", [{ ...key, frame: 0, value: null }]), /retain/);
  assert.throws(() => patchKeys(p, "pose", [{ ...key, frame: 3, value: [0, 0] }]), /outside/);
});
