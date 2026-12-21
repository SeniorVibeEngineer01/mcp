import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { model, effort, execute } from "./sol.js";
import { Store } from "../src/store.js";
import { Renderer } from "../src/render.js";
import { inspectClip } from "../src/review.js";
import { GifReader } from "omggif";

const tasks = {
  courier:
    "Zeichne eine Pixel-Art-Kurierin mit wehendem Schal. Sie wechselt vom Gehen in einen Sprint und wieder zurück. Ich möchte die gesamte Bewegung als nahtlose Schleife mit natürlichen Armen und Beinen.",
  ninja:
    "Animiere einen Pixel-Art-Ninja, der durch einen See schwimmt. Die Bewegung soll natürlich aussehen und die fertige Szene nahtlos wieder von vorne beginnen.",
  knight:
    "Ein kleiner Pixel-Art-Ritter läuft über eine Waldlichtung, winkt und läuft weiter. Die Szene soll als Schleife funktionieren.",
};
export const trialRoot = (id: string) => {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw Error("Invalid run ID");
  return resolve("runs", id);
};
export const save = (path: string, v: unknown) => writeFileSync(path, JSON.stringify(v, null, 2) + "\n");
export const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
export function checkExport(store: Store, project: string, animation: string, path: string) {
  const p = store.load(project),
    r = new Renderer(store.load),
    a = p.animations[animation];
  const gif = new GifReader(readFileSync(join(path, "animation.gif")));
  if (
    !a ||
    gif.numFrames() !== a.durations.length ||
    a.durations.length < 2 ||
    p.width !== gif.width ||
    p.height !== gif.height
  )
    throw Error("Wrong GIF dimensions or frame count");
  const buf = Buffer.alloc(p.width * p.height * 4);
  for (const [i, t] of a.durations.entries()) {
    buf.fill(0);
    gif.decodeAndBlitFrameRGBA(i, buf);
    if (gif.frameInfo(i).delay * 10 !== t || !buf.equals(Buffer.from(r.frame(p, animation, i).data.buffer)))
      throw Error("Stale export at frame " + i);
  }
  const data = inspectClip(r, p, animation).data!;
  if (data.empty.length || data.duplicates.length === a.durations.length)
    throw Error("Empty frame or static result");
  return data;
}

export async function collect(id: string, task: string, rounds: number, server: string, agents: string) {
  if (!Object.hasOwn(tasks, task) || !Number.isInteger(rounds) || rounds < 2 || rounds > 10)
    throw Error("Choose courier, ninja or knight and 2–10 rounds per condition");
  if (!existsSync(server)) throw Error("Build the requested MCP server first");
  const dir = trialRoot(id),
    rules = readFileSync(agents, "utf8"),
    prompt =
      tasks[task as keyof typeof tasks] +
      " Nutze ausschließlich pixelart und arbeite selbstständig. Exportiere die fertige Animation lokal als GIF, PNG-Bildfolge und HTML-Player.";
  mkdirSync(dir);
  save(join(dir, "protocol.json"), {
    task,
    prompt,
    rounds,
    model,
    effort,
    rules,
    server,
    started: new Date(),
  });
  for (let i = 1; i <= rounds; i++)
    for (const guided of [false, true]) {
      const trial = (guided ? "repo-" : "free-") + i,
        path = join(dir, trial),
        cwd = mkdtempSync(join(tmpdir(), "pixelart-trial-"));
      const store = new Store(join(path, "artwork"));
      if (guided) writeFileSync(join(cwd, "AGENTS.md"), rules);
      const started = performance.now(),
        stats: Record<string, unknown> = { trial, guided, success: false };
      console.log("Starting", trial, task);
      try {
        const result = await execute(prompt, { cwd, server, artwork: store.root });
        Object.assign(stats, result, { elapsedMs: Math.round(performance.now() - started) });
        const calls = readFileSync(join(store.root, "calls.jsonl"), "utf8")
          .trim()
          .split(/\r?\n/)
          .map((x) => JSON.parse(x));
        const last = calls.filter((c) => c.tool === "export" && !c.error).at(-1);
        const exports = last?.result.filter((v: { reviewed: boolean }) => v.reviewed) ?? [];
        // Pre-registered selection: the longest reviewed animation in the final export.
        const anim = exports.sort((a: { animation: string }, b: { animation: string }) => {
          const clips = store.load(last.project).animations;
          return clips[b.animation].durations.length - clips[a.animation].durations.length;
        })[0];
        if (!anim) throw Error("No final reviewed export");
        const data = checkExport(store, last.project, anim.animation, anim.path);
        save(join(path, "checks.json"), data);
        const bytes = readFileSync(join(anim.path, "animation.gif"));
        writeFileSync(join(path, "clip.gif"), bytes);
        Object.assign(stats, {
          success: true,
          project: last.project,
          clip: anim.animation,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
      } catch (e) {
        stats.error = String(e);
        stats.elapsedMs ??= Math.round(performance.now() - started);
      } finally {
        save(join(path, "metrics.json"), stats);
        rmSync(cwd, { recursive: true, force: true });
      }
      console.log(trial, stats.elapsedMs, stats.success, stats.error ?? "");
      if (!stats.usage) throw Error("Codex session did not finish. Check " + path);
    }
}
