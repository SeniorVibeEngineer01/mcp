import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { Store } from "../src/store.js";
import { newProject, animate } from "../src/model.js";
import { exportClip } from "../src/export.js";

test("SFX MCP links current visuals and audio, protects saved timelines and exports individual takes", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "sfx-stdio-"));
  const art = new Store(join(root, "art")),
    sounds = join(root, "sounds");
  const p = newProject({
    id: "lake",
    width: 32,
    height: 20,
    palette: { B: "123466" },
    layers: [{ name: "water", ops: ["box B 0 11 32 9"] }],
  });
  animate(p, "rain", {
    durations: [30, 100, 70, 200],
    effects: [
      { kind: "rain", id: "mist" },
      { kind: "splash", id: "drop", start: 2, end: 3, at: [24, 12] },
    ],
  });
  art.create(p);
  const client = new Client({ name: "sound-test", version: "1" });
  t.after(async () => {
    await client.close();
    rmSync(root, { recursive: true, force: true });
  });
  const entry = fileURLToPath(new URL("../src/sfx/server.js", import.meta.url));
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [entry, sounds, art.root] }),
  );
  const tools = await client.listTools();
  assert.deepEqual(tools.tools.map((t) => t.name).sort(), ["compose", "edit", "export", "inspect", "review"]);
  const call = async (name: string, args: Record<string, unknown>, fail = false) => {
    const res = await client.callTool({ name, arguments: args });
    assert.equal(Boolean(res.isError), fail, JSON.stringify(res.content).slice(0, 320));
    if (fail) return;
    const c = res.content[0];
    if (c.type !== "text") throw Error("Expected text");
    const result = JSON.parse(c.text);
    assert.deepEqual(res.structuredContent, result);
    return result;
  };
  const project = "pond",
    clip = { project: "lake", animation: "rain" };
  assert.equal((await call("inspect", {})).library.length, 24);
  await call("compose", { project: "../escape", kind: "jump" }, true);
  await call("compose", { project, clip: { ...clip, project: "../escape" } }, true);
  const created = await call("compose", { project, clip, events: [{ kind: "click", frame: 3, id: "end" }] });
  assert.deepEqual(
    created.events.map((e: { atMs: number }) => e.atMs),
    [0, 130, 200],
  );
  const saved = readFileSync(created.path);
  await call("compose", { project, kind: "fire" }, true);
  await call("edit", { project, events: [{ kind: "click", atMs: 400 }] }, true);
  await call("edit", { project, events: [{ kind: "click", frame: 4 }] }, true);
  assert.ok(saved.equals(readFileSync(created.path)));
  const first = await call("review", { project });
  assert.equal(first.stats.frames, 19200);
  assert.ok(existsSync(first.outputs.html));
  const next = await call("export", { project, individual: true, stems: true });
  assert.ok(readFileSync(next.outputs.audio).equals(readFileSync(first.outputs.audio)));
  const pixelExport = exportClip(art, p, "rain");
  assert.ok(readFileSync(join(pixelExport.path, "sheet.png")).equals(readFileSync(next.outputs.sheet)));
  assert.equal(readdirSync(next.outputs.takes).length, 3);
  assert.equal(readFileSync(next.outputs.actions).length, 19200 * 4 + 44);
  assert.equal(readFileSync(next.outputs.ambience).length, 19200 * 4 + 44);
  art.change("lake", (v) => animate(v, "rain", { durations: [40, 130, 200, 100] }));
  const revised = await call("export", { project });
  assert.notEqual(revised.outputs.audio, next.outputs.audio);
  assert.equal(revised.stats.frames, 470 * 48);
  const manifest = JSON.parse(readFileSync(revised.outputs.events, "utf8"));
  assert.deepEqual(
    manifest.events.map((e: { sample: number }) => e.sample),
    [0, 170 * 48, 370 * 48],
  );
  await call("edit", { project, saveAs: "other", mute: [manifest.events[1].id], remove: ["end"] });
  assert.equal((await call("inspect", { project: "other" })).count, 1);
  assert.ok(saved.equals(readFileSync(created.path)));
  await call("compose", { project: "boots", kind: "step_wood", variants: 3 });
  const takes = (await call("export", { project: "boots", individual: true })).outputs.takes;
  const paths = readdirSync(takes).map((f) => join(takes, f));
  assert.equal(paths.length, 3);
  assert.ok(!readFileSync(paths[0]).equals(readFileSync(paths[1])));
  assert.deepEqual((await call("inspect", {})).projects, ["boots", "other", "pond"]);
});
