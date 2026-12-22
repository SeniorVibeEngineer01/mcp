import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { parts, farmDemo } from "../src/music/project.js";

test("Music MCP imports an editor document, protects project files and delivers editable synchronized exports", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "music-server-"));
  const client = new Client({ name: "music-stdio", version: "1" });
  t.after(async () => {
    await client.close();
    rmSync(root, { recursive: true, force: true });
  });
  const entry = fileURLToPath(new URL("../src/music/server.js", import.meta.url));
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, root] }));
  const catalog = await client.listTools();
  assert.deepEqual(catalog.tools.map((tool) => tool.name).sort(), [
    "compose",
    "edit",
    "export",
    "inspect",
    "review",
  ]);
  const call = async (name: string, args: Record<string, unknown>, fail = false) => {
    const r = await client.callTool({ name, arguments: args });
    assert.equal(Boolean(r.isError), fail, JSON.stringify(r.content).slice(0, 320));
    if (r.content[0].type !== "text") throw Error("Missing text");
    if (fail) return r.content[0].text;
    const result = JSON.parse(r.content[0].text);
    assert.deepEqual(r.structuredContent, result);
    return result;
  };
  const project = "river";
  await call("compose", { project: "../escape", durationMs: 5000 }, true);
  await call("compose", { project: "con", durationMs: 5000 }, true);
  await call("compose", {
    project,
    devlog: {
      ...farmDemo,
      title: "</title><script>window.bad=1</script>",
      brand: "Farm",
      last_export: "",
      voice_seed: 0,
      scenes: farmDemo.scenes.map((s) => ({ ...s, voice: "Hi", text: "<test & cue>" })),
    },
  });
  const path = join(root, project + ".json"),
    original = readFileSync(path, "utf8");
  await call("compose", { project, durationMs: 7000 }, true);
  await call("edit", { project, settings: { cues: [{ atMs: 15500, kind: "cut" }] } }, true);
  assert.equal(readFileSync(path, "utf8"), original);
  await call("edit", { project, settings: { energy: 0.76, voiceover: true }, saveAs: "other" });
  assert.equal(readFileSync(path, "utf8"), original);
  assert.deepEqual((await call("inspect", {})).projects, ["other", "river"]);
  const review = await call("review", { project });
  assert.equal(review.stats.frames, 672000);
  assert.ok(existsSync(review.outputs.audio));
  const doc = readFileSync(review.outputs.html, "utf8");
  assert.ok(!doc.includes("window.bad=1</script>") && doc.includes("&lt;test &amp; cue&gt;"));
  const first = await call("export", { project, stems: true });
  assert.ok(readFileSync(first.outputs.audio).equals(readFileSync(review.outputs.audio)));
  const bridge = fileURLToPath(new URL("../src/music/studio.js", import.meta.url));
  const source = join(root, "studio project.json");
  const output = join(root, "sound track.wav");
  const fromStudio = (...extra: string[]) =>
    execFileSync(process.execPath, [bridge, source, output, ...extra], { stdio: "pipe" });
  writeFileSync(source, "\uFEFF" + JSON.stringify(farmDemo));
  fromStudio();
  assert.ok(readFileSync(output).equals(readFileSync(first.outputs.audio)));
  assert.throws(() => fromStudio(), /EEXIST/);
  rmSync(output);
  writeFileSync(source, JSON.stringify({ ...farmDemo, style: "classic" }));
  assert.throws(() => fromStudio(first.outputs.project), /andere Dauer/);
  assert.ok(!existsSync(output));
  writeFileSync(source, JSON.stringify({ ...farmDemo, music_style: "chip" }));
  fromStudio(first.outputs.project);
  assert.ok(readFileSync(output).equals(readFileSync(first.outputs.audio)));
  rmSync(output);
  fromStudio(first.outputs.project, "--sfx");
  const withEffects = readFileSync(output);
  assert.equal(withEffects.length, 672000 * 4 + 44);
  assert.ok(!withEffects.equals(readFileSync(first.outputs.audio)));
  rmSync(output);
  writeFileSync(source, JSON.stringify({ ...farmDemo, music_style: "off" }));
  fromStudio("--sfx");
  assert.equal(readFileSync(output).length, withEffects.length);
  assert.ok(!readFileSync(output).equals(withEffects));
  for (const part of parts) assert.equal(readFileSync(first.outputs[part]).length, 672000 * 4 + 44);
  const originalNotes = (await call("inspect", { project, part: "melody" })).notes;
  await call("edit", { project, settings: { overrides: { melody: [{ ...originalNotes[0], midi: 63 }] } } });
  const current = await call("inspect", { project, part: "melody" });
  assert.equal(current.notes.length, 1);
  assert.equal(current.notes[0].midi, 63);
  const next = await call("export", { project });
  assert.notEqual(first.outputs.audio, next.outputs.audio);
  assert.ok(!readFileSync(first.outputs.audio).equals(readFileSync(next.outputs.audio)));
});
