import test from "node:test";
import assert from "node:assert/strict";
import { animate, newProject, projectSchema, validate, type Actor } from "../src/model.js";
import { physicsFrame, sceneAnalysis } from "../src/scene.js";
import { Renderer } from "../src/render.js";
import { Raster } from "../src/pixels.js";

const dot = (id: string, width = 1, height = 1) =>
  newProject({
    id,
    width,
    height,
    palette: { A: "ff0000" },
    layers: [{ name: "ink", ops: ["dot A 0 0"] }],
  });
const actor = (x: number, body?: Actor["body"], y = 0): Actor => ({
  project: "dot",
  animation: "base",
  x,
  y,
  body,
});
const stage = (actors: Actor[], durations: number[], sprites = [dot("dot")]) => {
  const load = (id: string) => sprites.find((p) => p.id === id)!;
  const project = newProject({ id: "world", width: 64, height: 32, palette: {} });
  animate(project, "run", { durations, actors });
  const scene = project.animations.run;
  validate(projectSchema.parse(project), load);
  const renderer = new Renderer(load);
  const play = (i: number) => renderer.playback(scene, actors[i]);
  const physics = (i: number) => play(i).physics!;
  const report = () => sceneAnalysis(renderer, project, "run")!;
  return { renderer, project, scene, play, physics, report };
};
const near = (x: number, expected: number, tolerance = 1e-7) =>
  assert.ok(Math.abs(x - expected) < tolerance, x + " vs " + expected);

test("Different masses exchange equal and opposite impulses, conserving momentum and kinetic energy", () => {
  const left = actor(0, { mass: 2, velocity: [100, 0], restitution: 1 });
  const right = actor(12, { mass: 3 });
  // Two-pixel boxes meet after 10 px / (100 px/s) = 100 ms.
  for (const order of [
    [left, right],
    [right, left],
  ]) {
    const { physics, play, renderer, scene, report } = stage(order, [40, 60, 50, 100], [dot("dot", 2, 2)]);
    const a = order.indexOf(left),
      b = order.indexOf(right);
    assert.deepEqual(
      play(a).samples.map((s) => s.x),
      [0, 4, 10, 9],
      "rebound of the lighter body",
    );
    assert.deepEqual(
      play(b).samples.map((s) => s.x),
      [12, 12, 12, 16],
    );
    const v = physics(a).final.vx,
      w = physics(b).final.vx;
    near(v, -20);
    near(w, 80);
    near(2 * v + 3 * w, 200);
    near(2 * v * v + 3 * w * w, 20_000);
    const samples = physicsFrame(renderer, scene, 2)!;
    assert.deepEqual(samples[a].contacts, [b]);
    const events = report()[a].physics!.events;
    assert.equal(events.length, 1);
    assert.equal(events[0].other, b);
    assert.equal(events[0].frame, 2);
    near(events[0].timeMs, 100);
    near(events[0].impulse[0], -240);
    near(physics(b).events[0].impulse[0], 240);
  }
});

test("Multiple wall rebounds between displayed frames cannot tunnel or depend on seek order", () => {
  const wall = { type: "static" as const, restitution: 1 };
  const actors = [actor(0, wall), actor(2, { velocity: [1000, 0] }), actor(11, wall)];
  const { physics, renderer, project, report } = stage(actors, [20, 30, 20]);
  // Accessible x ranges from 1 to 10, with turns at 8 ms and every 9 ms thereafter.
  for (const index of [2, 0, 1, 2]) {
    const frame = renderer.frame(project, "run", index);
    assert.deepEqual(
      Array.from(frame.data.keys()).filter((i) => frame.data[i]),
      [0, index === 0 ? 2 : 4, 11],
    );
  }
  assert.deepEqual(
    physics(1).events.map((e) => e.timeMs),
    [8, 17, 26, 35, 44, 53, 62],
  );
  assert.deepEqual(report()[1].physics!.contacts, []);
  near(physics(1).final.x, 2);
  const coarse = stage(actors, [70]);
  near(coarse.physics(1).final.x, 2);
  near(coarse.physics(1).final.vx, -1000);
  assert.equal(physics(0).final.x, 0);
  assert.equal(physics(2).final.x, 11);
});

test("Mirrored local boxes drive a kinematic push while decorative sprites remain independent", () => {
  const pusher: Actor = {
    ...actor(0, { type: "kinematic", box: [0, 0, 1, 1] }),
    project: "rod",
    path: [[2, 6, 0]],
    flip: true,
  };
  const actors = [actor(4), pusher, actor(5, { mass: 3 })];
  const { physics, play, renderer, project, report } = stage(
    actors,
    [100, 100, 100],
    [dot("dot"), dot("rod", 4)],
  );
  assert.deepEqual(
    play(1).samples.map((s) => s.x),
    [0, 3, 6],
  );
  assert.deepEqual(
    play(2).samples.map((s) => s.x),
    [5, 7, 10],
  );
  assert.equal(play(0).physics, undefined);
  const image = renderer.frame(project, "run", 2);
  assert.deepEqual(
    Array.from(image.data.keys()).filter((i) => image.data[i]),
    [4, 9, 10],
  );
  near(physics(2).events[0].timeMs, 1000 / 30, 1e-5);
  near(physics(2).events[0].impulse[0], 90);
  near(physics(2).final.x, 13);
  assert.deepEqual(report()[2].physics!.contacts, [{ other: 1, first: 1, last: 2, frames: 2 }]);
});

test("Free fall, floor friction and a timed jump respect frame duration and mass", () => {
  const mover = actor(2, {
    mass: 2,
    velocity: [12, 0],
    gravity: 100,
    impulses: [{ frame: 5, x: 6, y: -40 }],
  });
  const floor = { ...actor(0, { type: "static", friction: 1 }, 6), project: "floor" };
  const { physics, report } = stage([mover, floor], Array(7).fill(100), [dot("floor", 64), dot("dot")]);
  const { samples, events } = physics(0);
  for (let i = 0; i < 4; i++) near(samples[i].y, 50 * (i / 10) ** 2);
  near(samples[4].y, 5);
  near(samples[4].vx, 0);
  near(samples[4].vy, 0);
  near(samples[5].vx, 3);
  near(samples[5].vy, -20);
  near(samples[6].y, 3.5);
  near(samples[6].x - samples[5].x, 0.3);
  assert.deepEqual(
    events.map((e) => e.kind),
    ["impact", "impulse"],
  );
  near(events[0].timeMs, Math.sqrt(0.1) * 1000, 0.25);
  assert.equal(events[1].timeMs, 500);
  assert.deepEqual(report()[0].physics!.contacts, [{ other: 1, first: 4, last: 5, frames: 2 }]);
});

test("Scene skeleton, rendered sprite and grounded feet follow the same solved actor", () => {
  const walker = dot("walker", 24, 20);
  walker.layers = [
    { name: "torso", ops: ["box A 9 5 3 3"] },
    { name: "boot", ops: [] },
  ];
  walker.rig = {
    boot: {
      parent: "torso",
      kind: "leg",
      root: [10, 7],
      upper: 4,
      lower: 4,
      bend: "right",
      width: 3,
      colors: "AAAA",
    },
  };
  animate(walker, "stand", { durations: [100], targets: { boot: [[10, 14]] }, ground: { y: 15 } });
  const saved = structuredClone(walker);
  const person = {
    ...actor(2, { velocity: [80, 0], impulses: [{ frame: 1, x: 0, y: -30 }] }),
    project: "walker",
    animation: "stand",
    y: 5,
  };
  const wall = { ...actor(34, { type: "static" }), project: "wall" };
  const { renderer, project, play, report } = stage(
    [person, wall],
    [100, 100, 100],
    [walker, dot("wall", 1, 32)],
  );
  assert.deepEqual(
    play(0).samples.map((s) => [s.x, s.y]),
    [
      [2, 5],
      [10, 5],
      [10, 2],
    ],
  );
  const image = renderer.frame(project, "run", 2);
  const guide = renderer.overlay(new Raster(64, 32), project, "run", 2);
  const local = renderer.overlay(new Raster(24, 20), walker, "stand", 0);
  assert.ok(local.data.some(Boolean));
  assert.ok(image.get(20, 8));
  for (const [i, pixel] of local.data.entries())
    if (pixel) assert.equal(guide.get(10 + (i % 24), 2 + Math.floor(i / 24)), pixel);
  assert.equal(report()[0].feet.boot.contacts, 2);
  assert.deepEqual(walker, saved);
});

test("Glancing passes, disabled bodies and independent lanes never receive impulses", () => {
  const { physics, play } = stage(
    [actor(1, { velocity: [100, 0] }), actor(4, { type: "static" }, 1), actor(6)],
    [100, 100],
  );
  assert.equal(play(0).samples[1].x, 11);
  assert.deepEqual(physics(0).events, []);
  // The axis intervals meet only for an instant at one corner.
  const cross = stage([actor(0, { velocity: [10, 10] }), actor(3, { type: "static" }, 1)], [300]);
  near(cross.physics(0).final.x, 3);
  near(cross.physics(0).final.y, 3);
  assert.deepEqual(cross.physics(0).events, []);
});

test("A single push propagates through a chain without inventing secondary impact events", () => {
  const { physics } = stage([actor(0, { velocity: [90, 0] }), actor(10, {}), actor(11, {})], [100, 500]);
  // At 100 ms the three touching masses share 90 units of momentum.
  for (let i = 0; i < 3; i++) {
    const track = physics(i);
    near(track.final.vx, 30);
    near(track.final.x, 24 + i);
    assert.equal(track.eventCount, i === 1 ? 2 : 1);
    near(
      track.events.reduce((sum, e) => sum + e.impulse[0], 0),
      i === 0 ? -60 : 30,
    );
  }
});

test("A stack under gravity rests on a fixed support with no drift or phantom impacts", () => {
  const boxes = Array.from({ length: 6 }, (_, i) => actor(0, { mass: i + 1, gravity: 300 }, i));
  const floor = actor(0, { type: "static" }, 6);
  const { physics } = stage([...boxes, floor], [500, 1000, 2000]);
  for (let i = 0; i <= 6; i++) {
    const track = physics(i);
    near(track.final.y, i);
    near(track.final.vy, 0);
    assert.equal(track.eventCount, 0);
  }
});

test("A panning camera zooms the solved positions without changing the impact time", () => {
  const { scene, renderer, project, physics } = stage(
    [actor(8, { velocity: [10, 0], restitution: 1 }), actor(11, { velocity: [-10, 0] })],
    [100, 100, 100],
  );
  scene.camera = {
    keys: [
      { frame: 0, x: 0, y: 0, zoom: 2 },
      { frame: 2, x: 2, y: 0 },
    ],
  };
  for (const [i, row] of [
    [16, 17, 22, 23],
    [16, 17, 18, 19],
    [12, 13, 18, 19],
  ].entries()) {
    const frame = renderer.frame(project, "run", i);
    for (let x = 0; x < frame.w; x++) {
      assert.equal(!!frame.get(x, 0), row.includes(x));
      assert.equal(!!frame.get(x, 1), row.includes(x));
    }
  }
  assert.equal(physics(0).events[0].timeMs, 100);
  assert.deepEqual(
    physics(1).samples.map((s) => s.x),
    [11, 10, 11],
  );
});

test("A driver can stop flush against a wall or push a box up to it", () => {
  const driver: Actor = { ...actor(0, { type: "kinematic" }), path: [[1, 2, 0]] };
  const touching = stage([driver, actor(3, { type: "static" })], [200, 100]);
  assert.deepEqual(touching.physics(0).samples[1].contacts, [1]);
  const push = stage([driver, actor(2, {}), actor(4, { type: "static" })], [200, 100]);
  near(push.physics(1).final.x, 3);
  near(push.physics(1).final.vx, 0);
  assert.deepEqual(push.physics(1).samples[1].contacts, [0, 2]);
});

test("Invalid physics inputs and contradictory constraints fail explicitly", () => {
  const one = (a: Actor) => stage([a], [100]);
  assert.throws(() => one(actor(0, { mass: 0 })));
  assert.throws(() => one(actor(0, { restitution: 1.1 })));
  assert.throws(() => one(actor(0, { type: "static", velocity: [1, 0] })), /Only dynamic/);
  assert.throws(() => one(actor(0, { box: [0, 0, 2, 1] })), /outside sprite/);
  assert.throws(() => one(actor(0, { impulses: [{ frame: 1, x: 10, y: 0 }] })), /outside timeline/);
  assert.throws(() => one({ ...actor(0, {}), path: [[0, 1, 0]] }), /Only kinematic/);
  assert.throws(() => stage([actor(0, {}), actor(0, {})], [100]), /overlap/);
  const driver: Actor = { ...actor(0, { type: "kinematic" }), path: [[1, 6, 0]] };
  const wall = actor(3, { type: "static" });
  assert.throws(() => stage([driver, wall], [100, 100]), /immovable/);
  assert.throws(() => stage([driver, actor(2, {}), wall], [100, 100]), /trapped/);
});
