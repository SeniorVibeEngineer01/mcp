import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { GifReader } from "omggif";
import { PNG } from "pngjs";

// Drive the installed interface in a separate process. No in-process server or shared caches.
async function session(t: TestContext, backend = "auto") {
  const root = mkdtempSync(join(tmpdir(), "pixel-contract-"));
  const entry = fileURLToPath(new URL("../src/server.js", import.meta.url));
  let client: Client;
  async function restart() {
    await client?.close();
    client = new Client({ name: "contract", version: "1" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [entry, root],
        env: { ...getDefaultEnvironment(), PIXELART_MOTION: backend },
      }),
    );
  }
  t.after(async () => {
    await client?.close();
    rmSync(root, { recursive: true, force: true });
  });
  await restart();

  async function call(name: string, args: Record<string, unknown>, failure?: RegExp) {
    const response = await client.callTool({ name, arguments: args });
    const [first, image] = response.content;
    assert.equal(first.type, "text");
    assert.equal(Boolean(response.isError), !!failure, name + " " + first.text.slice(0, 400));
    if (failure) assert.match(first.text, failure);
    return {
      data: failure ? undefined : JSON.parse(first.text),
      image: image?.type === "image" ? Buffer.from(image.data, "base64") : undefined,
    };
  }
  return { root, restart, call };
}

const palette = { K: "000000", R: "ff0000", G: "00ff00", B: "0000ff" };
const sprite = { project: "flag", animation: "wave" };
const scene = { project: "harbor", animation: "duet" };
const spriteMs = [40, 110, 50];
const sceneMs = [20, 20, 80, 30, 50, 100, 100];

// Two rows per frame. A dot is transparent on the flag and dark on the stage.
const flag = ["KR../.G..", ".BR./..G.", "..KR/B..G"];
// At 0,20,40,120,150,200,300 ms the flag shows frames 0,0,1,1,2,0,1.
// The reflected flag runs at half speed with a 90 ms lead: 1,1,1,2,2,2,1.
// The first flag starts clipped. On frame 3 the second covers its top row.
const duet = [
  "R......RB./G......G..",
  "KR....RB../.G....G...",
  "..BR.RB.../...G.G....",
  "...RK...../...GG.B...",
  "..RK.KR.../..GB.BG...",
  ".RK.KR..../.G..BG....",
  ".RB...BR../.G.....G..",
];
function expected(rows: string, background = "00000000") {
  const colors: Record<string, string> = {
    ".": background,
    K: "000000ff",
    R: "ff0000ff",
    G: "00ff00ff",
    B: "0000ffff",
  };
  return Buffer.from([...rows.replace("/", "")].map((c) => colors[c]).join(""), "hex");
}

async function harbor(call: Awaited<ReturnType<typeof session>>["call"]) {
  await call("create_project", {
    project: sprite.project,
    width: 4,
    height: 2,
    palette,
    layers: [{ name: "cloth", ops: ["grid 0 0 KR../.G.."] }],
  });
  await call("animate", {
    ...sprite,
    durations: spriteMs,
    tracks: {
      cloth: [
        [0, 0],
        [1, 0],
        [2, 0],
      ],
    },
    layerCels: { cloth: { 1: ["dot B 0 0"] } },
    cels: { 2: ["dot B 0 1"] },
  });
  await call("create_project", {
    project: scene.project,
    width: 10,
    height: 2,
    palette: { D: "102030" },
    layers: [{ name: "sea", ops: ["box D 0 0 10 2"] }],
  });
  await call("compose_scene", {
    ...scene,
    durations: sceneMs,
    actors: [
      { ...sprite, x: -1, y: 0, path: [[6, 5, 0]] },
      { ...sprite, x: 6, y: 0, path: [[6, 0, 0]], flip: true, cycles: 1, offsetMs: 90 },
    ],
  });
}

function extract(image: PNG, x: number, y: number, w: number, h: number) {
  assert.ok(x >= 0 && y >= 0 && x + w <= image.width && y + h <= image.height);
  return Buffer.concat(
    Array.from({ length: h }, (_, i) => {
      const start = ((y + i) * image.width + x) * 4;
      return image.data.subarray(start, start + 4 * w);
    }),
  );
}

function checkExport(dir: string, width: number, ms: number[], frames: Buffer[]) {
  const read = (file: string) => readFileSync(join(dir, file));
  const sheet = PNG.sync.read(read("sheet.png"));
  const meta = JSON.parse(read("sheet.json").toString());
  const gif = new GifReader(read("animation.gif"));
  assert.deepEqual([gif.width, gif.height, gif.numFrames()], [width, 2, ms.length]);
  assert.equal(meta.frames.length, ms.length);
  assert.equal(readdirSync(join(dir, "frames")).length, ms.length);
  const canvas = Buffer.alloc(width * 2 * 4);
  for (const [i, pixels] of frames.entries()) {
    const { x, y, w, h, file, ms: delay } = meta.frames[i];
    assert.deepEqual([w, h, delay], [width, 2, ms[i]], "sheet timing " + i);
    assert.deepEqual(extract(sheet, x, y, w, h), pixels, "sheet pixels " + i);
    const frame = PNG.sync.read(read(join("frames", file)));
    assert.deepEqual([frame.width, frame.height], [width, 2]);
    assert.deepEqual(frame.data, pixels, "PNG pixels " + i);
    assert.equal(gif.frameInfo(i).delay * 10, ms[i], "GIF timing " + i);
    // Keep previous pixels until disposal clears them, as a player would.
    gif.decodeAndBlitFrameRGBA(i, canvas);
    assert.deepEqual(canvas, pixels, "GIF playback " + i);
    if (gif.frameInfo(i).disposal === 2) canvas.fill(0);
  }
}

test("MCP playback matches hand-drawn pixels at time boundaries, clipping, mirroring and overlaps", async (t) => {
  const { call } = await session(t);
  await harbor(call);
  await call("review", sprite);
  const solo = (await call("export", { project: sprite.project, animations: ["wave"] })).data[0];
  checkExport(
    solo.path,
    4,
    spriteMs,
    flag.map((rows) => expected(rows)),
  );
  const frames = duet.map((rows) => expected(rows, "102030ff"));
  // Random access must match sequential playback even across a cycle boundary.
  for (const i of [6, 0, 3, 5, 2, 1, 4]) {
    const { image } = await call("preview", { ...scene, frames: [i], scale: 1 });
    assert.ok(image);
    assert.deepEqual(PNG.sync.read(image).data, frames[i], "scene preview " + i);
  }
  await call("review", scene);
  const pair = (await call("export", { project: scene.project, animations: ["duet"] })).data[0];
  checkExport(pair.path, 10, sceneMs, frames);
});

test("A one-pixel source edit in the middle of a scene blocks the whole batch before writing", async (t) => {
  const { root, call, restart } = await session(t);
  await harbor(call);
  const batch = { project: scene.project, animations: ["base", "duet"] };
  await call("review", batch);
  const previous = (await call("export", batch)).data;
  assert.ok(previous.every((item: { protected: boolean }) => item.protected));
  await call("edit", { ...sprite, replace: true, cels: { 2: ["dot R 0 1"] } }, /Protected clip harbor\/duet/);
  await call("protection", { ...batch, action: "unlock" });
  const files = () => readdirSync(join(root, "exports", scene.project)).sort();
  const before = files();
  // Only wave frame 2 changes. Neither the first nor the last scene frame displays it.
  await call("edit", { ...sprite, replace: true, cels: { 2: ["dot R 0 1"] } });
  assert.deepEqual((await call("compare", sprite)).data.changes, [{ frame: 2, pixels: 1 }]);
  await call("export", batch, /duet.*preview/);
  assert.deepEqual(files(), before, "a rejected batch must not publish the valid first clip");
  await call("undo", { project: sprite.project });
  const restored = (await call("export", batch)).data;
  assert.notEqual(restored[1].path, previous[1].path);
  for (const [base, pair] of [previous, restored]) {
    checkExport(base.path, 10, [100], [expected("........../..........", "102030ff")]);
    checkExport(
      pair.path,
      10,
      sceneMs,
      duet.map((rows) => expected(rows, "102030ff")),
    );
  }
  await restart();
  await call("export", batch, /base.*duet/);
  await call("review", batch);
  assert.equal((await call("export", batch)).data.length, 2);
});

test("A panning collision keeps world and screen tracks separate across export and recovery", async (t) => {
  const { call, restart } = await session(t);
  for (const [project, color] of [
    ["left", "R"],
    ["right", "B"],
  ])
    await call("create_project", {
      project,
      width: 1,
      height: 1,
      palette,
      layers: [{ name: "lamp", ops: ["dot " + color + " 0 0"] }],
    });
  const project = "station",
    shot = { project, animation: "collision" };
  await call("create_project", {
    project,
    width: 12,
    height: 3,
    palette,
    layers: [{ name: "sky", ops: ["dot G 10 0"] }],
  });
  await call("compose_scene", {
    ...shot,
    frames: 5,
    ms: 100,
    actors: [
      { project: "left", animation: "base", x: 4, y: 2, body: { velocity: [10, 0], restitution: 1 } },
      { project: "right", animation: "base", x: 9, y: 2, body: { velocity: [-10, 0], restitution: 1 } },
    ],
    camera: {
      keys: [
        { frame: 0, x: 0, y: 0 },
        { frame: 4, x: 4, y: 0 },
      ],
      layers: { sky: 0.25 },
    },
  });
  const query = { ...shot, colors: ["R", "B", "G"], actors: [0, 1] };
  const report = (await call("inspect_batch", query)).data;
  const xs = (series: { samples: number[][] }, i: number) => series.samples.map((row) => row[i]);
  // The left lamp exactly follows the camera until impact, while the other
  // moves two screen pixels per frame. Equal masses then swap velocities.
  assert.deepEqual(xs(report.colors[0], 1), [4, 4, 4, 2, 0]);
  assert.deepEqual(xs(report.colors[1], 1), [9, 7, 5, 5, 5]);
  assert.deepEqual(xs(report.actors[0], 4), [4, 5, 6, 5, 4]);
  assert.deepEqual(xs(report.actors[1], 4), [9, 8, 7, 8, 9]);
  assert.equal(report.colors[2].last[1], 9);
  const { timeline } = (await call("inspect", { ...shot, frame: 2 })).data;
  assert.equal(timeline.camera.x, 2);
  assert.equal(timeline.physics[0].events[0].timeMs, 200);
  assert.equal(timeline.physics[0].vx, -10);
  await call("review", shot);
  const { checkpoint } = (await call("export", { project, animations: [shot.animation] })).data[0];
  await restart();
  await call("animate", { ...shot, camera: null }, /Protected clip/);
  await call("protection", { project, action: "unlock", animations: [shot.animation] });
  await call("animate", { ...shot, camera: null });
  assert.deepEqual(xs((await call("inspect_batch", query)).data.colors[0], 1), [4, 5, 6, 5, 4]);
  await call("checkpoint", { project, action: "restore", checkpoint });
  assert.deepEqual((await call("inspect_batch", query)).data, report);
});

test("Reviewed exports survive retries, shared edits, excessive undo and restarts until explicitly unlocked", async (t) => {
  const { call, restart } = await session(t);
  await harbor(call);
  const project = { project: sprite.project };
  const selected = { ...project, animations: [sprite.animation] };
  await call("protection", { ...selected, action: "lock" }, /review/);
  await call("review", sprite);
  const frozen = (await call("export", selected)).data[0];
  assert.ok(frozen.protected && frozen.checkpoint);
  await restart();
  assert.equal((await call("inspect", project)).data.protected.wave, frozen.checkpoint);
  await call("animate", { ...project, animation: "other", frames: 3 });
  await call("undo", project);
  // The next undo would remove wave. A rejected request must never pop history.
  for (let n = 0; n < 2; n++) await call("undo", project, /Protected clip flag\/wave/);
  await call("edit", { ...project, palette: { R: "ff3399" } }, /Protected clip/);
  await call("animate", { ...sprite, durations: [40, 100, 60] }, /Protected clip/);
  await call("edit", { ...project, palette: { U: "101010" } }); // unused color
  await call("draw", { ...project, layers: [{ name: "otherArt", onlyIn: ["other"], ops: ["dot B 0 0"] }] });
  assert.equal((await call("compare", { ...sprite, checkpoint: "start" })).data.identical, true);
  await call("export", { ...selected, requireReview: false, protect: false });
  await call("edit", { ...project, palette: { R: "ff3399" } }, /Protected clip/);
  const released = (await call("protection", { ...selected, action: "unlock" })).data;
  assert.ok(released.backup.checkpoint);
  await call("animate", { ...sprite, durations: [40, 100, 60] });
  await call("animate", { ...project, animation: "other", frames: 6 });
  assert.equal((await call("compare", sprite)).data.identical, true);
  const delta = (await call("compare", { ...sprite, checkpoint: "start" })).data;
  assert.equal(delta.timingChanges, 2);
  assert.equal(delta.changedPixels, 0);
  await call("review", sprite);
  await call("protection", { ...selected, action: "lock" });
  await call(
    "checkpoint",
    { ...project, action: "restore", checkpoint: frozen.checkpoint },
    /Protected clip/,
  );
  await call("protection", { ...selected, action: "unlock" });
  const restored = (
    await call("checkpoint", { ...project, action: "restore", checkpoint: frozen.checkpoint })
  ).data;
  assert.deepEqual(restored.restored, ["flag"]);
  const original = (await call("inspect", sprite)).data;
  assert.deepEqual(original.timeline.durations, spriteMs);
  assert.equal(original.clips.other, undefined);
  assert.equal(original.palette.U, undefined);
  await call("checkpoint", { ...project, action: "restore", checkpoint: restored.backup.checkpoint });
  assert.equal((await call("inspect", sprite)).data.clips.other, 6);
});

test("A frozen scene compares historical sources and restores the entire graph even beyond undo", async (t) => {
  const { call, restart } = await session(t);
  await harbor(call);
  const project = { project: scene.project };
  const snap = (await call("checkpoint", { ...project, action: "save", label: "First cut" })).data;
  assert.deepEqual(snap.linked, ["flag"]);
  const ref = { ...project, checkpoint: snap.checkpoint };
  await call("edit", { project: sprite.project, palette: { R: "55aa77" } });
  const changed = (await call("compare", { ...ref, animation: scene.animation })).data;
  assert.equal(changed.changedFrames, 7);
  assert.equal(changed.timingChanges, 0);
  for (let i = 0; i < 22; i++)
    await call("animate", { ...project, animation: "other", frames: 1, ms: 100 + i * 10 });
  await restart();
  assert.ok(
    (await call("checkpoint", { ...project, action: "list" })).data.checkpoints.some(
      (c: { label: string }) => c.label === "First cut",
    ),
  );
  const plan = (await call("checkpoint", { ...ref, action: "preview" })).data;
  assert.deepEqual(plan.difference, ["harbor", "flag"]);
  await call("checkpoint", { ...ref, action: "restore" }, /includeLinked/);
  await call("review", sprite);
  await call("protection", { project: sprite.project, action: "lock", animations: ["wave"] });
  await call("checkpoint", { ...ref, action: "restore", includeLinked: true }, /Protected clip/);
  assert.equal((await call("inspect", project)).data.clips.other, 1, "no half restore");
  await call("protection", { project: sprite.project, action: "unlock", animations: ["wave"] });
  await call("checkpoint", { ...ref, action: "restore", includeLinked: false });
  assert.equal((await call("inspect", project)).data.clips.other, undefined);
  assert.equal((await call("compare", { ...ref, animation: scene.animation })).data.changedFrames, 7);
  const restored = (await call("checkpoint", { ...ref, action: "restore", includeLinked: true })).data;
  assert.deepEqual(restored.restored, ["flag"]);
  assert.equal((await call("compare", { ...ref, animation: scene.animation })).data.identical, true);
  await call("review", scene);
  const output = (await call("export", { ...project, animations: ["duet"] })).data[0];
  checkExport(
    output.path,
    10,
    sceneMs,
    duet.map((rows) => expected(rows, "102030ff")),
  );
});

test("Retries of an unchanged subpixel animation do not hide the previous edit from compare and undo", async (t) => {
  const { call, restart } = await session(t);
  await harbor(call);
  const shade = {
    ...sprite,
    subpixel: [
      {
        layer: "cloth",
        pixels: [[1, 0]],
        ramp: "RG",
        mode: "step",
        keys: [
          [0, 0],
          [1, 1],
          [2, 0],
        ],
      },
    ],
  };
  await call("animate", shade);
  await restart();
  await call("animate", shade);
  const changed = (await call("compare", sprite)).data;
  assert.deepEqual(changed.changes, [{ frame: 1, pixels: 1 }], "retry consumed an undo slot");
  await call("undo", { project: sprite.project });
  assert.equal((await call("inspect", sprite)).data.timeline.subpixel, undefined);
  await call("review", sprite);
  const out = (await call("export", { project: sprite.project, animations: ["wave"] })).data;
  checkExport(
    out[0].path,
    4,
    spriteMs,
    flag.map((rows) => expected(rows)),
  );
});

test("Only committed edits consume the 20 undo slots, including after a restart and an abandoned branch", async (t) => {
  const { call, restart } = await session(t);
  const id = { project: "history" };
  const value = async () => (await call("inspect", id)).data.palette.K;
  await call("create_project", {
    ...id,
    width: 1,
    height: 1,
    palette: { K: "000000" },
    layers: [{ name: "ink", ops: ["dot K 0 0"] }],
  });
  const history = ["000000"];
  for (let i = 1; i <= 23; i++) {
    const color = i.toString(16).padStart(6, "0");
    const edit = { ...id, palette: { K: color } };
    await call("edit", edit);
    history.push(color);
    await call("edit", edit); // retry after a lost response
    await call(
      "edit",
      { ...id, palette: { K: "ffffff" }, layers: [{ name: "ink", ops: ["dot K 0 0"] }], order: ["ghost"] },
      /order/i,
    );
    assert.equal(await value(), color);
  }
  await restart();
  assert.equal((await call("compare", { ...id, revisionsBack: 20 })).data.changedPixels, 1);
  for (let i = 0; i < 20; i++) {
    await call("undo", id);
    history.pop();
    assert.equal(await value(), history.at(-1), "undo step " + (i + 1));
    if (i === 5) {
      await call("edit", { ...id, palette: { K: "ff3399" } });
      await call("undo", id);
      assert.equal(await value(), history.at(-1));
      await restart();
    }
  }
  await call("undo", id, /No earlier revision/);
  assert.equal(await value(), "000003");
  assert.deepEqual((await call("inspect", { ...id, layer: "ink" })).data.source.ops, ["dot K 0 0"]);
});

test("A color change in linked artwork reveals exactly the visible detail, leaving detached copies alone", async (t) => {
  const { call, restart } = await session(t);
  const atlas = { project: "atlas" };
  const actor = { project: "face" };
  const clip = { ...actor, animation: "look" };
  await call("create_project", { ...atlas, width: 1, height: 1, palette: { R: "ff0000" } });
  await call("drawings", { ...atlas, define: { eye: { width: 1, height: 1, ops: ["dot R 0 0"] } } });
  await call("create_project", {
    ...actor,
    width: 5,
    height: 2,
    palette: { R: "ff0000" },
    layers: [
      { name: "moving", ops: [] },
      { name: "fixed", ops: [] },
      { name: "cover", ops: ["dot R 1 0"] },
    ],
  });
  const link = { source: "atlas", drawing: "eye" };
  await call("drawings", {
    ...actor,
    place: [
      { ...link, id: "left", layer: "moving", at: [0, 0] },
      { ...link, id: "right", layer: "fixed", at: [4, 1] },
    ],
  });
  await call("drawings", { ...actor, detach: ["right"] });
  await call("animate", {
    ...clip,
    frames: 6,
    tracks: { moving: [[0, 0], [1, 0], [2, 0], [5, 0], false, [3, 0]] },
  });
  await restart();
  const report = await call("pixel_checks", {
    ...clip,
    crops: false,
    details: [{ name: "iris", layer: "moving", at: [0, 0] }],
  });
  const iris = report.data.details[0];
  // Frames 1, 3 and 4 look identical. They get there by three different mechanisms.
  assert.deepEqual(iris.counts, { visible: 3, occluded: 1, clipped: 1, hidden: 1 });
  const clipped = report.data.findings.find((f: { kind: string }) => f.kind === "clipped");
  assert.deepEqual(clipped?.at, [5, 0], "off-canvas detail position");
  assert.deepEqual(
    iris.spans.map((s: { state: string; start: number }) => [s.start, s.state]),
    [
      [1, "occluded"],
      [3, "clipped"],
      [4, "hidden"],
    ],
  );
  const selection = { ...actor, animations: ["look"] };
  async function check(color: string) {
    await call("review", clip);
    const result = await call("export", selection);
    const rows = ["XR...", ".R...", ".RX..", ".R...", ".R...", ".R.X."];
    checkExport(
      result.data[0].path,
      5,
      Array(6).fill(100),
      rows.map((row) => expected(row.replace("X", color) + "/....R")),
    );
  }
  await check("R");
  await call("edit", { ...atlas, palette: { R: "00ff00" } }, /Protected clip face\/look/);
  await call("protection", { ...selection, action: "unlock" });
  await call("edit", { ...atlas, palette: { R: "00ff00" } });
  await call("export", selection, /look.*preview/);
  await check("G");
});

type Point3 = [number, number, number];
type Arm = [Point3, Point3, Point3];
const distance = (a: Point3, b: Point3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// Independently probe the swept arm, including the loop seam. No contact solver
// or optimizer score participates. Each probe tests distance to a known sphere.
function clearance(poses: Arm[]) {
  let min = Infinity;
  for (const [i, pose] of poses.entries()) {
    const next = poses[(i + 1) % poses.length];
    for (let n = 0; n <= 64; n++) {
      const points = pose.map((p, j) => p.map((x, k) => x + ((next[j][k] - x) * n) / 64));
      for (let bone = 0; bone < 2; bone++) {
        const [a, b] = [points[bone], points[bone + 1]];
        for (let u = 0; u <= 128; u++) {
          const x = a[0] + ((b[0] - a[0]) * u) / 128 - 24;
          const y = a[1] + ((b[1] - a[1]) * u) / 128 - 16;
          const z = a[2] + ((b[2] - a[2]) * u) / 128;
          min = Math.min(min, x * x + y * y + z * z);
        }
      }
    }
  }
  return Math.sqrt(min) - 1.4;
}

for (const backend of ["typescript", "rust"]) {
  const missing =
    backend === "rust" && !existsSync(new URL("../native/pixelart-motion.node", import.meta.url));
  test(
    "MCP optimized arm clears the obstacle in physical space using " + backend,
    { skip: missing },
    async (t) => {
      const { call } = await session(t, backend);
      const actor = { project: "reach" };
      const clip = { ...actor, animation: "grab" };
      await call("create_project", {
        ...actor,
        width: 40,
        height: 40,
        palette,
        layers: [
          { name: "body", ops: ["box G 14 9 10 14"] },
          { name: "arm", ops: [] },
        ],
      });
      const volumes = { pin: { a: [24, 16, 0], radius: 0.4 } };
      const arm = {
        parent: "body",
        kind: "arm",
        root: [18, 16],
        upper: 7,
        lower: 6,
        width: 2,
        colors: "KRGB",
        pole: [0, 1, 0],
        bend: "right",
      };
      await call("rig", { ...actor, limbs: { arm }, volumes });
      const durations = [120, 80, 70, 80, 60, 90, 120];
      const targets = [-5, -4, -2, 0, -2, -4, -5].map((z, i) => [i, 24, 16, z]);
      await call("animate", { ...clip, durations, keys: { ik3: { arm: targets } } });
      async function poses() {
        const out: Arm[] = [];
        for (const frame of durations.keys()) {
          const state = (await call("inspect", { ...clip, frame })).data;
          const pose: Arm = state.timeline.joints.arm.space.points;
          assert.deepEqual(pose[0], [18, 16, 0]);
          assert.ok(Math.abs(distance(pose[0], pose[1]) - 7) < 1e-6, "upper arm stretched");
          assert.ok(Math.abs(distance(pose[1], pose[2]) - 6) < 1e-6, "forearm stretched");
          out.push(pose);
        }
        return out;
      }
      async function exportedPixels() {
        const proof = await call("review", clip);
        assert.deepEqual(proof.data.images, ["normal", "skeleton"]);
        const result = await call("export", { ...actor, animations: [clip.animation], protect: false });
        const dir = join(result.data[0].path, "frames");
        return readdirSync(dir)
          .sort()
          .map((file) => PNG.sync.read(readFileSync(join(dir, file))).data);
      }
      const before = await poses();
      assert.deepEqual(before[3][2], [24, 16, 0]);
      assert.ok(clearance(before) < -1.39, "the original hand intersects the obstacle");
      const original = await exportedPixels();
      const suggestion = (await call("optimize_motion", { ...clip, protectFrames: [1], maxCandidates: 90 }))
        .data;
      assert.equal(suggestion.backend, backend);
      assert.ok(suggestion.recommended, "expected a feasible detour");
      assert.deepEqual(await poses(), before, "preview mutated the original");
      await call("optimize_motion", { ...clip, apply: suggestion.recommended });
      const saved = (await call("inspect", clip)).data;
      assert.deepEqual(saved.volumes, volumes);
      assert.deepEqual(saved.rig.arm, arm);
      assert.deepEqual(saved.timeline.durations, durations);
      const after = await poses();
      // The protected-frame contract covers visible pixels, not unrounded 3D elbow coordinates.
      const updated = await exportedPixels();
      for (const i of [0, 1, 6]) {
        assert.deepEqual(after[i][2], before[i][2], "protected wrist " + i);
        assert.ok(updated[i].equals(original[i]), "protected pixels " + i);
      }
      assert.ok(!updated[3].equals(original[3]), "correction must reach the rendered frame");
      const gap = clearance(after);
      assert.ok(gap >= -1e-5, "arm still penetrates the obstacle by " + -gap + "px");
      await call("undo", actor);
      assert.deepEqual(await poses(), before, "undo must restore the original path");
    },
  );
}
