import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve, join } from "node:path";
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, cpSync } from "node:fs";
import { strict as check } from "node:assert";
import { GifReader } from "omggif";
import { PNG } from "pngjs";
import { Store } from "../src/store.js";
import { analyze, Renderer } from "../src/render.js";
import { clip } from "../src/model.js";
import { preview } from "../src/export.js";
import { instructions as standardInstructions, tasks as standardTasks } from "./tasks.js";
import { limbPrompt, limbTasks, verifyMotion } from "./limbs.js";
import { writeGallery, study, gallery } from "./gallery.js";
import { boneTasks, boneInstructions, verifyBones } from "./bones.js";
import { musicPrompt, verifyMusic } from "./music.js";
import { effectsPrompt, verifyEffects } from "./effects.js";
import { atelierPrompt, atelierTechnical, verifyAtelier } from "./atelier.js";
import { depthPrompt, depthTechnical, spatialTechnical, verifyDepth } from "./depth.js";
import { boxer, optimizePrompt, verifyPolish } from "./optimize.js";
import { regattaPrompt, verifyRegatta } from "./regatta.js";
import { interactionPrompt, verifyInteraction } from "./interaction.js";
const interactionSuite = process.argv.includes("--interaction");
const regattaSuite = process.argv.includes("--regatta");
const optimizeSuite = process.argv.includes("--optimize");
const spatialSuite = process.argv.includes("--spatial");
const depthSuite = spatialSuite || process.argv.includes("--depth") || process.argv.includes("--depth-auto");
const atelierSuite = process.argv.includes("--atelier") || process.argv.includes("--atelier-auto");
const guided =
  interactionSuite ||
  optimizeSuite ||
  spatialSuite ||
  process.argv.includes("--atelier-auto") ||
  process.argv.includes("--depth-auto");
const limbSuite = process.argv.includes("--limbs");
const boneSuite = process.argv.includes("--bones");
const musicSuite = process.argv.includes("--music");
const automatic = process.argv.includes("--effects-auto");
const effectsSuite = automatic || process.argv.includes("--effects");
if (
  [
    limbSuite,
    boneSuite,
    musicSuite,
    effectsSuite,
    atelierSuite,
    depthSuite,
    optimizeSuite,
    regattaSuite,
    interactionSuite,
  ].filter(Boolean).length > 1
)
  throw Error("Choose one test suite");
const articulated = limbSuite || boneSuite;
const oneShot =
  musicSuite ||
  effectsSuite ||
  atelierSuite ||
  depthSuite ||
  optimizeSuite ||
  regattaSuite ||
  interactionSuite;
const tasks = oneShot ? [] : boneSuite ? boneTasks : limbSuite ? limbTasks : standardTasks;
const [runName, sourceRun] = process.argv
  .slice(2)
  .filter(
    (s) =>
      ![
        "--limbs",
        "--bones",
        "--music",
        "--effects",
        "--effects-auto",
        "--atelier",
        "--atelier-auto",
        "--depth",
        "--depth-auto",
        "--spatial",
        "--optimize",
        "--regatta",
        "--interaction",
      ].includes(s),
  );
if (optimizeSuite && !sourceRun)
  throw Error("Supply a previous run with the boxing project as the second argument.");
if (oneShot && !optimizeSuite && sourceRun) throw Error("One-shot tests always start with an empty store");

const model = "gpt-6.2-sol",
  effort = "medium";
const runId = runName ?? new Date().toISOString().replace(/[:.]/g, "-");
const runDir = (s: string) => {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw Error("Invalid run ID");
  return resolve("runs", s);
};
const dir = runDir(runId);
const original = optimizeSuite ? join(runDir(sourceRun), "artwork", boxer + ".json") : undefined;
if (original && !existsSync(original)) throw Error("Missing original " + original);
if (existsSync(dir))
  throw Error("Choose a fresh run ID. To resume, supply a new ID followed by the incomplete ID.");
const store = new Store(join(dir, musicSuite ? "soundtracks" : "artwork"));
if (original) copyFileSync(original, join(store.root, boxer + ".json"));
const service = musicSuite ? "music" : "pixelart";
const callsPath = join(store.root, "calls.jsonl");
const soundRoot = join(dir, "sounds");
const config = (entry: string, ...roots: string[]) =>
  "{command=" +
  JSON.stringify(process.execPath) +
  ",args=" +
  JSON.stringify([resolve(entry), ...roots, "--trace"]) +
  ',required=true,default_tools_approval_mode="approve",startup_timeout_sec=30}';
const args = [
  "exec",
  "--model",
  model,
  "-c",
  "model_reasoning_effort=" + effort,
  "--ignore-user-config",
  "-c",
  "mcp_servers." +
    service +
    "=" +
    config(musicSuite ? "dist/src/music/server.js" : "dist/src/server.js", store.root),
  ...(effectsSuite
    ? ["-c", "mcp_servers.sfx=" + config("dist/src/sfx/server.js", soundRoot, store.root)]
    : []),
  "--sandbox",
  "read-only",
  "--no-subagents",
  "--ephemeral",
  "--json",
  "-",
];

type Call = {
  tool: string;
  project?: string;
  animation?: string;
  animations?: string[];
  elapsedMs: number;
  error: boolean;
  image: boolean;
  skeleton?: boolean;
  depth?: boolean;
  result?: { path: string; animation: string; reviewed: boolean }[];
};
function calls(path = callsPath): Call[] {
  return existsSync(path)
    ? readFileSync(path, "utf8")
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((s) => JSON.parse(s))
    : [];
}
const json = (path: string, v: unknown) => writeFileSync(path, JSON.stringify(v, null, 2) + "\n");

async function execute(prompt: string) {
  const proc = spawn("codex", args, { windowsHide: true, stdio: "pipe", timeout: 900_000 });
  const done = new Promise<number | null>((resolve, reject) => {
    proc.on("error", reject);
    proc.on("close", resolve);
  });
  const toolErrors: { tool: string; message: string }[] = [];
  let diagnostics = "",
    answer = "",
    errors: string[] = [],
    tools = 0,
    unexpected = false;
  let usage: Record<string, number> | undefined;
  proc.stderr.on("data", (b) => {
    diagnostics = (diagnostics + b.toString()).slice(-3000);
  });
  proc.stdin.on("error", () => {});
  proc.stdin.end(prompt);
  for await (const line of createInterface({ input: proc.stdout })) {
    const ev = JSON.parse(line);
    if (ev.type === "turn.completed") usage = ev.usage;
    if (ev.type === "error" || ev.type === "turn.failed") errors.push(ev.message ?? ev.error?.message);
    if (ev.type === "item.completed") {
      const item = ev.item;
      if (item.type === "agent_message") answer = item.text;
      if (item.type === "mcp_tool_call") {
        if (item.server !== service && !(effectsSuite && item.server === "sfx")) unexpected = true;
        tools++;
        const message = item.error?.message ?? item.result?.content?.[0]?.text ?? "";
        if (item.status === "failed" || item.result?.isError || message.startsWith("Input validation error"))
          toolErrors.push({ tool: item.tool, message: message.slice(0, 320) });
      }
      if (["file_change", "web_search", "command_execution"].includes(item.type)) unexpected = true;
    }
  }
  const code = await done;
  if (code !== 0 || !usage || unexpected)
    throw Error(
      "Codex exit " + code + " unexpected tool=" + unexpected + " " + errors.join(" ") + " " + diagnostics,
    );
  return { usage, answer, cliToolEvents: tools, toolErrors };
}

function verify(i: number, log: Call[], out: string) {
  const task = tasks[i],
    p = store.load(task.project);
  check.equal(p.width, task.width);
  check.equal(p.height, task.height);
  const successful = log.filter((c) => !c.error && c.project === task.project);
  if ("required" in task)
    for (const tool of task.required)
      check.ok(
        successful.some((c) => c.tool === tool),
        "Missing " + tool,
      );
  check.ok(
    successful.some((c) =>
      [
        "create_project",
        "edit",
        "draw",
        "animate",
        "compose_scene",
        "transition",
        "gait",
        "retarget",
      ].includes(c.tool),
    ),
    "No MCP changes",
  );
  const exports = successful.filter((c) => c.tool === "export").flatMap((c) => c.result ?? []);
  const report: Record<string, unknown> = {};
  if (limbSuite && (i === 1 || i === 2)) {
    const previous = JSON.parse(readFileSync(join(dir, String(i), "project.json"), "utf8"));
    const r = new Renderer(store.load);
    for (const key of Object.keys(previous.animations)) {
      check.deepEqual(clip(p, key).durations, clip(previous, key).durations, "Changed timings on " + key);
      const old = r.all(previous, key);
      r.all(p, key).forEach((frame, j) =>
        check.ok(
          frame.data.every((c, n) => c === old[j].data[n]),
          "Changed earlier pose: " + key + " " + j,
        ),
      );
    }
  }
  if (!limbSuite && i === 3) {
    const original = JSON.parse(readFileSync(join(dir, "2", "project.json"), "utf8"));
    check.notDeepEqual(p.animations.walk, original.animations.walk);
    original.animations.walk = p.animations.walk;
    check.deepEqual(p, original, "Unrelated layers or clips changed during correction");
  }
  for (const [key, n] of Object.entries(task.clips)) {
    const info = clip(p, key);
    check.equal(info.durations.length, n);
    if (i === 4) {
      check.ok(info.durations.every((d) => d === 100));
      check.deepEqual(new Set(info.actors?.map((a) => a.project)), new Set(["knight", "creature"]));
    }
    const checks = successful.filter((c) =>
      c.animations ? c.animations.includes(key) : (c.animation ?? "base") === key,
    );
    check.ok(
      checks.some((c) => (c.tool === "preview" || c.tool === "review") && c.image && !c.depth),
      "Missing preview " + key,
    );
    check.ok(
      checks.some((c) => c.tool === "analyze" || c.tool === "review"),
      "Missing analysis " + key,
    );
    const lastExport = exports.filter((c) => c.animation === key).at(-1);
    check.ok(lastExport?.reviewed, "Missing final review " + key);
    const path = lastExport.path;
    check.ok(path, "Missing export " + key);
    const renderer = new Renderer(store.load);
    const frames = renderer.all(p, key);
    const analysis = analyze(frames);
    check.equal(analysis.empty.length, 0);
    check.ok(n === 1 || analysis.duplicates.length < n, "Static animation");
    const gif = new GifReader(readFileSync(join(path, "animation.gif")));
    check.equal(gif.numFrames(), n);
    const sheet = PNG.sync.read(readFileSync(join(path, "sheet.png")));
    const meta = JSON.parse(readFileSync(join(path, "sheet.json"), "utf8"));
    check.equal(meta.frames.length, n);
    check.ok(readFileSync(join(path, "index.html"), "utf8").includes("data:image/png;base64,"));
    for (const [j, f] of frames.entries()) {
      const m = meta.frames[j];
      const img = PNG.sync.read(readFileSync(join(path, "frames", m.file)));
      check.equal(img.width, f.w);
      check.equal(img.height, f.h);
      const decoded = Buffer.alloc(img.data.length);
      gif.decodeAndBlitFrameRGBA(j, decoded);
      check.deepEqual(decoded, img.data);
      check.equal(gif.frameInfo(j).delay * 10, info.durations[j]);
      for (let y = 0; y < f.h; y++) {
        const start = ((m.y + y) * sheet.width + m.x) * 4;
        check.ok(
          sheet.data
            .subarray(start, start + f.w * 4)
            .equals(img.data.subarray(y * f.w * 4, (y + 1) * f.w * 4)),
          "sheet mismatch",
        );
      }
      for (let j = 0; j < f.data.length; j++)
        if (img.data.readUInt32LE(j * 4) !== f.data[j]) throw Error("Outdated export");
    }
    const motion = boneSuite
      ? verifyBones(renderer, p, key)
      : limbSuite
        ? verifyMotion(renderer, p, key)
        : undefined;
    if (articulated) {
      check.ok(
        checks.some((c) => c.image && !c.depth && (c.skeleton || c.tool === "review")),
        "No skeleton check on " + key,
      );
      check.ok(
        checks.some((c) => c.image && !c.depth && !c.skeleton),
        "No clean preview on " + key,
      );
      check.deepEqual(analysis.clipped, [], key + " clipped: " + analysis.clippedSources);
      writeFileSync(
        join(out, key + "-joints.png"),
        preview(
          renderer,
          p,
          key,
          frames.map((_, j) => j),
          { skeleton: true, scale: 4 },
        ).image,
      );
    }
    report[key] = { path, ...analysis, motion };
    const indices = Array.from({ length: Math.min(n, articulated ? 16 : 8) }, (_, j) =>
      n <= 8 || articulated ? j : Math.round(((n - 1) * j) / 7),
    );
    writeFileSync(
      join(out, key + ".png"),
      preview(new Renderer(store.load), p, key, indices, { scale: 6 }).image,
    );
  }
  json(join(out, "project.json"), p);
  return report;
}

console.log("Codex", model, effort, "→", dir);
json(join(dir, "run.json"), {
  model,
  effort,
  limbSuite,
  boneSuite,
  musicSuite,
  effectsSuite,
  atelierSuite,
  depthSuite,
  spatialSuite,
  optimizeSuite,
  regattaSuite,
  interactionSuite,
  agentsAvailable: existsSync("AGENTS.md"),
  original,
  guided,
  automatic,
  resumedFrom: optimizeSuite ? undefined : sourceRun,
  started: new Date(),
});
if (oneShot) {
  const prompt = optimizeSuite
    ? optimizePrompt
    : depthSuite
      ? depthPrompt + (spatialSuite ? spatialTechnical : guided ? depthTechnical : "")
      : atelierSuite
        ? atelierPrompt + (guided ? atelierTechnical : "")
        : effectsSuite
          ? effectsPrompt +
            (automatic
              ? " Verwende für Regen, Feuer und Spritzwasser die visuellen Effekte von pixelart. Lass sfx die Geräusche automatisch aus der Animation ableiten."
              : "")
          : regattaSuite
            ? regattaPrompt
            : interactionSuite
              ? interactionPrompt
              : musicPrompt;
  writeFileSync(join(dir, "prompt.txt"), prompt);
  const start = performance.now();
  const result = await execute(prompt);
  const elapsedMs = Math.round(performance.now() - start);
  const log = calls(),
    soundLog = effectsSuite ? calls(join(soundRoot, "calls.jsonl")) : [];
  const serverMs = [...log, ...soundLog].reduce((sum, c) => sum + c.elapsedMs, 0);
  json(join(dir, "metrics.json"), { model, effort, elapsedMs, serverMs, ...result });
  check.ok(result.cliToolEvents > 0, "No MCP calls");
  const exports = log.filter((c) => c.tool === "export" && !c.error).flatMap((c) => c.result ?? []);
  const report = optimizeSuite
    ? verifyPolish(store, new Store(join(runDir(sourceRun), "artwork")), log, result.cliToolEvents)
    : depthSuite
      ? verifyDepth(store, log, guided, spatialSuite)
      : atelierSuite
        ? verifyAtelier(store, log, guided)
        : effectsSuite
          ? verifyEffects(soundRoot, store.root, exports, automatic)
          : regattaSuite
            ? verifyRegatta(exports.at(-1))
            : interactionSuite
              ? verifyInteraction(store, log)
              : verifyMusic(store.root);
  json(join(dir, "verified.json"), report);
  if ((guided || regattaSuite) && "checks" in report)
    for (const [name, passed] of Object.entries(report.checks))
      check.ok(passed, "Failed test criterion: " + name);
  console.log(elapsedMs + " ms", result.cliToolEvents + " tool calls", result.usage, report);
}
// Reuse only fully verified snapshots. Never overwrite the earlier attempt or its exports.
// The live archive in a failed run may contain later, unverified changes. Freeze
// the server's own metadata at each verified step and resume from the last one.
function copyArchive(from: string, to: string) {
  for (const name of [".protected", ".checkpoints"]) {
    const source = join(from, name);
    if (existsSync(source)) cpSync(source, join(to, name), { recursive: true });
  }
}
let resume = Boolean(sourceRun);
let verifiedArchive: string | undefined;
for (const [i, task] of tasks.entries()) {
  const out = join(dir, String(i + 1));
  mkdirSync(out);
  const prompt =
    "required" in task
      ? boneInstructions + task.prompt
      : "extra" in task
        ? limbPrompt(task)
        : standardInstructions + task.prompt;
  writeFileSync(join(out, "prompt.txt"), prompt);
  if (resume) {
    const previous = join(runDir(sourceRun), String(i + 1));
    if (existsSync(join(previous, "verified.json"))) {
      check.equal(
        readFileSync(join(previous, "prompt.txt"), "utf8"),
        prompt,
        "Prompt changed, start a clean run",
      );
      for (const f of [
        "project.json",
        "metrics.json",
        "verified.json",
        ...Object.keys(task.clips).map((k) => k + ".png"),
        ...(articulated ? Object.keys(task.clips).map((k) => k + "-joints.png") : []),
      ])
        copyFileSync(join(previous, f), join(out, f));
      copyFileSync(join(out, "project.json"), join(store.root, task.project + ".json"));
      copyArchive(previous, out);
      verifiedArchive = out;
      continue;
    }
    resume = false;
  }
  if (verifiedArchive) {
    copyArchive(verifiedArchive, store.root);
    verifiedArchive = undefined;
  }
  const start = performance.now(),
    first = calls().length;
  console.log("Starting", i + 1, task.project, Object.keys(task.clips));
  const result = await execute(prompt);
  const elapsedMs = Math.round(performance.now() - start);
  const log = calls().slice(first);
  const sum = (types?: string[]) =>
    Math.round(log.filter((c) => !types || types.includes(c.tool)).reduce((n, c) => n + c.elapsedMs, 0));
  const reviewed = new Set<string>();
  let corrections = 0;
  for (const c of log) {
    if (c.error || c.project !== task.project) continue;
    for (const key of c.animations ?? [c.animation ?? "base"]) {
      if (c.image) reviewed.add(key);
      if (["animate", "edit", "draw", "undo", "compose_scene"].includes(c.tool) && reviewed.delete(key))
        corrections++;
    }
  }
  const stats = {
    model,
    effort,
    elapsedMs,
    serverMs: sum(),
    renderMs: sum(["analyze", "preview", "review", "export"]),
    calls: log.length,
    failures: log.filter((c) => c.error).length,
    corrections,
    ...result,
  };
  json(join(out, "metrics.json"), stats);
  console.log(elapsedMs + " ms", log.length + " tool calls", stats.usage);
  check.ok(result.cliToolEvents > 0, "No pixelart tool calls in Codex JSONL");
  const report = verify(i, log, out);
  copyArchive(store.root, out);
  json(join(out, "verified.json"), report);
  console.log("Verified", Object.keys(report));
}
if (verifiedArchive) copyArchive(verifiedArchive, store.root);
if (limbSuite) console.log(writeGallery(dir));
if (boneSuite) {
  const pilot = store.load("pilot"),
    scout = store.load("scout");
  check.deepEqual(
    pilot,
    JSON.parse(readFileSync(join(dir, "1", "project.json"), "utf8")),
    "Changed source rig",
  );
  check.deepEqual(pilot.animations.walk.durations, scout.animations.walk.durations);
  writeFileSync(
    join(dir, "bewegung.html"),
    gallery([
      study(
        "Pilotin",
        "Gehen",
        "Automatisch erzeugter Schrittzyklus mit fixierten Standfüßen.",
        pilot,
        "walk",
      ),
      study("Pilotin", "Winken", "Folge der Hand und achte auf den nachschwingenden Schal.", pilot, "wave"),
      study(
        "Waldläufer",
        "Übertragung",
        "Gleiches Timing auf einer Figur mit kürzeren Beinen.",
        scout,
        "walk",
      ),
    ]),
  );
}
