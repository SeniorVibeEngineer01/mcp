import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../src/store.js";
import { animate, newProject } from "../src/model.js";
import { Renderer } from "../src/render.js";
import { inspectClip } from "../src/review.js";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "archive-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const store = new Store(root);
  store.create(
    newProject({
      id: "actor",
      width: 2,
      height: 2,
      palette: { R: "ff0000" },
      layers: [{ name: "lamp", ops: ["dot R 0 0"] }],
    }),
  );
  const scene = newProject({ id: "scene", width: 8, height: 8, palette: {} });
  animate(scene, "roll", {
    durations: [100, 100],
    actors: [{ project: "actor", animation: "base", x: 2, y: 3 }],
  });
  store.create(scene);
  const { checkpoint } = store.archive.save("scene", "manual", "before");
  return {
    store,
    root,
    scene,
    checkpoint,
    source: join(root, "actor.json"),
    target: join(root, "scene.json"),
  };
}

test("Restoring a missing dependency keeps the previous live scene in the safety copy", (t) => {
  const { store, root, checkpoint, source } = fixture(t);
  store.change("scene", (p) => {
    p.animations.roll.durations = [90, 70];
  });
  unlinkSync(source);
  const fresh = new Store(root);
  const plan = fresh.restore("scene", checkpoint, undefined, true);
  assert.deepEqual(plan.missing, ["actor"]);
  assert.throws(() => fresh.restore("scene", checkpoint, false), /missing linked/);
  assert.ok(!existsSync(source));
  const result = fresh.restore("scene", checkpoint, true);
  assert.deepEqual(result.restored, ["scene", "actor"]);
  assert.deepEqual(fresh.load("scene").animations.roll.durations, [100, 100]);
  assert.equal(fresh.load("actor").palette.R, "ff0000");
  assert.ok(result.backup);
  fresh.restore("scene", result.backup.checkpoint, true);
  assert.deepEqual(fresh.load("scene").animations.roll.durations, [90, 70]);
});

test("A deleted protected scene and its actor can be recovered together without weakening the lock", (t) => {
  const { store, root, scene, source, target } = fixture(t);
  const { integrity } = inspectClip(new Renderer(store.load), scene, "roll");
  const { roll } = store.archive.lock("scene", { roll: integrity }, "lock");
  unlinkSync(target);
  unlinkSync(source);
  const fresh = new Store(root);
  assert.throws(
    () => fresh.create(newProject({ id: "scene", width: 1, height: 1, palette: {} })),
    /Protected clip/,
  );
  const result = fresh.restore("scene", roll, true);
  assert.deepEqual(result.restored, ["scene", "actor"]);
  assert.deepEqual(fresh.archive.protected("scene"), { roll });
  assert.throws(
    () =>
      fresh.change("actor", (p) => {
        p.palette.R = "00ff00";
      }),
    /Protected clip/,
  );
});

test("Corruption in the last dependency aborts recovery before any writes or history changes", (t) => {
  const { store, root, checkpoint, target } = fixture(t);
  store.change("scene", (p) => {
    p.animations.roll.durations = [110, 130];
  });
  const manifest = JSON.parse(
    readFileSync(join(root, ".checkpoints", "scene", checkpoint + ".json"), "utf8"),
  );
  const file = join(root, ".checkpoints", ".objects", manifest.sources.actor + ".json");
  writeFileSync(file, readFileSync(file, "utf8").replace("ff0000", "001122"));
  const current = readFileSync(target);
  const count = store.archive.list("scene").length;
  // Preview cannot rely on a later backup write to catch damaged source data.
  assert.throws(
    () => store.restore("scene", checkpoint, undefined, true),
    /Damaged checkpoint object for actor/,
  );
  assert.throws(() => store.restore("scene", checkpoint, true), /Damaged checkpoint object for actor/);
  assert.deepEqual(readFileSync(target), current);
  assert.deepEqual(store.previous("scene").animations.roll.durations, [100, 100]);
  assert.equal(store.archive.list("scene").length, count);
});
