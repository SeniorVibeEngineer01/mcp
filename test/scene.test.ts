import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, validate, type Actor } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { sceneAnalysis } from "../src/scene.js";
import { Raster } from "../src/pixels.js";

function fixture(options: Partial<Actor> = {}) {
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
  animate(sprite, "step", {
    durations: [100, 100, 100, 100],
    targets: {
      boot: [
        [10, 14],
        [9, 14],
        [8, 14],
        [9, 14],
      ],
    },
    ground: { y: 15 },
  });
  const scene = newProject({ id: "stage", width: 64, height: 32, palette: {} });
  const actor: Actor = { project: "walker", animation: "step", x: 12, y: 3, ...options };
  animate(scene, "loop", { durations: [100, 100, 100, 100], actors: [actor] });
  const render = () => new Renderer(() => sprite);
  const report = () => sceneAnalysis(render(), scene, "loop")![0];
  return { scene, sprite, actor, report, render };
}
test("Scene contact uses reflected ankles, path positions, and the loop seam", () => {
  const ex = fixture({
    path: [
      [2, 14, 3],
      [3, 13, 3],
    ],
  });
  assert.deepEqual(ex.report().feet.boot.slip, []);
  ex.actor.flip = true;
  assert.deepEqual(ex.report().feet.boot.slip, [0, 1, 2, 3]);
  assert.equal(ex.report().feet.boot.maxSlip, 2);
  ex.actor.path = [
    [2, 10, 3],
    [3, 11, 3],
  ];
  assert.deepEqual(ex.report().feet.boot.slip, []);
  ex.actor.path = [
    [2, 10, 4],
    [3, 11, 3],
  ];
  assert.ok(ex.report().feet.boot.vertical.includes(2));
});
test("A shared stance can be pinned across frame zero without modifying the sprite", () => {
  const { sprite, scene, report, actor, render } = fixture({ flip: true });
  const source = structuredClone(sprite);
  assert.equal(report().feet.boot.slip.length, 4);
  actor.plantFeet = true;
  const leg = report().feet.boot;
  assert.deepEqual(leg.slip, []);
  assert.deepEqual(leg.lockMiss, []);
  const r = render();
  const frames = r.all(scene, "loop");
  for (const f of frames) assert.deepEqual(f.data, frames[0].data);
  assert.ok(r.hasSkeleton(scene, "loop"));
  const overlay = r.overlay(new Raster(scene.width, scene.height), scene, "loop", 1);
  assert.ok(overlay.data.some(Boolean));
  assert.deepEqual(sprite, source);
  actor.path = [
    [1, 36, 3],
    [3, 12, 3],
  ];
  assert.ok(report().feet.boot.lockMiss.length > 0);
});
test("Scene ground reports missing, inferred and explicit rows", () => {
  const { sprite, actor, report, scene } = fixture();
  delete sprite.animations.step.ground;
  assert.equal(report().ground, "missing");
  actor.plantFeet = true;
  assert.throws(report, /groundY/);
  animate(sprite, "stand", { durations: [100], ground: { y: 15 } });
  assert.deepEqual(report().ground, { source: "inferred", local: 15, y: 18 });
  actor.groundY = 18;
  assert.deepEqual(report().ground, { source: "actor", local: 15, y: 18 });
  actor.groundY = 33;
  assert.throws(() => validate(scene, () => sprite), /outside scene/);
});
test("Cycle fitting considers unequal times, offsets and pixel-equivalent poses", () => {
  const { sprite, scene, actor, report, render } = fixture({ offsetMs: 40 });
  scene.animations.loop.durations = [150, 150, 200];
  assert.equal(report().loop.continued, 1);
  assert.ok(report().loop.differingPixels > 0);
  assert.equal(report().loop.suggestedCycles, 1);
  actor.cycles = "fit";
  assert.equal(report().loop.differingPixels, 0);
  assert.equal(report().loop.continued, 0);
  assert.deepEqual(
    render()
      .playback(scene.animations.loop, actor)
      .samples.map((s) => s.frame),
    [0, 1, 2],
  );
  delete actor.cycles;
  sprite.animations.step.targets!.boot[1] = [10, 14];
  assert.equal(report().loop.differingPixels, 0);
  assert.equal(report().loop.suggestedCycles, undefined);
  actor.path = [[2, 26, 3]];
  assert.equal(report().loop.pathJump, true);
});
