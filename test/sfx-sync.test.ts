import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, type Actor } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { synchronize } from "../src/sfx/sync.js";

function fixture() {
  const sprite = newProject({
    id: "walker",
    width: 24,
    height: 20,
    palette: { A: "bc4060" },
    layers: [
      { name: "body", ops: ["box A 9 5 3 3"] },
      { name: "boot", ops: [] },
    ],
  });
  sprite.rig = {
    boot: {
      parent: "body",
      kind: "leg",
      root: [10, 7],
      upper: 4,
      lower: 4,
      bend: "right",
      width: 3,
      colors: "AAAA",
    },
  };
  animate(sprite, "walk", {
    durations: [100, 100, 100, 100],
    targets: {
      boot: [
        [10, 14],
        [10, 12],
        [10, 14],
        [10, 14],
      ],
    },
    ground: { y: 15 },
    effects: [{ kind: "magic", id: "a", at: [2, 8], start: 1, end: 1 }],
  });
  const scene = newProject({ id: "scene", width: 64, height: 32, palette: {} });
  const actor: Actor = {
    project: "walker",
    animation: "walk",
    x: 0,
    y: 3,
    cycles: 2,
    plantFeet: true,
    flip: true,
  };
  animate(scene, "path", { durations: Array(8).fill(100), actors: [actor] });
  const render = () => new Renderer(() => sprite);
  return { sprite, scene, actor, render };
}
test("Each actual touchdown generates one footstep even across frame zero, idle poses stay silent", () => {
  const { sprite, render } = fixture();
  const link = { project: "walker", animation: "walk", effects: false };
  const cues = () => synchronize(render(), sprite, link, true);
  assert.deepEqual(
    cues().map((e) => [e.frame, e.kind]),
    [[2, "step_grass"]],
  );
  animate(sprite, "walk", { targets: { boot: [[10, 14]] } });
  assert.deepEqual(cues(), []);
  animate(sprite, "walk", {
    targets: {
      boot: [
        [10, 14],
        [10, 14],
        [10, 12],
        [10, 12],
      ],
    },
  });
  assert.deepEqual(
    cues().map((e) => e.frame),
    [0],
  );
  assert.deepEqual(synchronize(render(), sprite, link, false), []);
  assert.deepEqual(synchronize(render(), sprite, { ...link, surface: "off" }, true), []);
});
test("Mirrored and retimed actors reuse scene pose samples for footsteps and sprite effects", () => {
  const { scene, actor, render } = fixture();
  const gather = () =>
    synchronize(render(), scene, { project: "scene", animation: "path", surface: "wood" }, true);
  const mirrored = gather();
  assert.deepEqual(
    mirrored.filter((e) => e.kind === "step_wood").map((e) => e.frame),
    [2, 6],
  );
  assert.deepEqual(
    mirrored.filter((e) => e.kind === "magic").map((e) => e.frame),
    [1, 5],
  );
  actor.flip = false;
  const normal = gather();
  assert.ok(mirrored.every((e, i) => e.pan! > normal[i].pan!));
  actor.offsetMs = 100;
  assert.deepEqual(
    gather()
      .filter((e) => e.kind === "step_wood")
      .map((e) => e.frame),
    [1, 5],
  );
  actor.x = -50;
  assert.deepEqual(gather(), []);
});
test("A two-cycle burst follows elapsed time while its ambient layer plays continuously", () => {
  const { scene, render } = fixture();
  animate(scene, "weather", {
    durations: [80, 30, 120, 100, 80, 40],
    effects: [
      { id: "water", kind: "rain", start: 1, end: 4 },
      { id: "hit", kind: "impact", cycles: 2 },
    ],
  });
  const cues = synchronize(render(), scene, { project: "scene", animation: "weather" }, true);
  assert.deepEqual(
    cues.map((e) => [e.frame, e.kind, e.durationMs]),
    [
      [1, "rain", 330],
      [0, "hit", undefined],
      [3, "hit", undefined],
    ],
  );
});
