import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { GifReader } from "omggif";
import { PNG } from "pngjs";

// Drive the installed interface in a separate process. No in-process server or shared caches.
async function session(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "pixel-contract-"));
  const entry = fileURLToPath(new URL("../src/server.js", import.meta.url));
  let client: Client;
  async function restart() {
    await client?.close();
    client = new Client({ name: "contract", version: "1" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, root] }));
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
