import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { strict as check } from "node:assert";
import { wav } from "../src/music/audio.js";
import { mix } from "../src/sfx/mix.js";
import { spec } from "../src/sfx/project.js";
import { prepare } from "../src/sfx/sync.js";
import { clip } from "../src/model.js";
import { inspectClip } from "../src/review.js";
import { PNG } from "pngjs";

export const effectsPrompt =
  "Erstelle mit pixelart und sfx eine fünf Sekunden lange Pixel-Art-Schleife am Waldsee im Regen. Am Ufer flackert ein Lagerfeuer. Ein Fisch springt kurz aus dem Wasser und landet mit einem hörbaren Spritzer. Prüfe das Ergebnis und liefere Animation, Ton und eine synchron abspielbare HTML-Vorschau. Nutze nur diese beiden MCP-Server.";
type Export = { path: string; animation: string; reviewed: boolean };

export function verifyEffects(root: string, artRoot: string, exports: Export[], automatic = false) {
  const dir = join(root, "exports");
  const folder = readdirSync(dir)
    .map((name) => join(dir, name))
    .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs)
    .at(-1);
  check.ok(folder);
  const p = spec.parse(JSON.parse(readFileSync(join(folder, "project.json"), "utf8")));
  const { timeline, visual } = prepare(p, artRoot);
  check.ok(visual, "Expected linked audiovisual player");
  check.equal(timeline.durationMs, 5000);
  check.ok(p.loop);
  const { art, animation, renderer, durations } = visual;
  const effects = clip(art, animation).effects ?? [];
  const result = exports
    .filter(
      (x) =>
        x.animation === animation &&
        x.reviewed &&
        JSON.parse(readFileSync(join(x.path, "sheet.json"), "utf8")).project === art.id,
    )
    .at(-1);
  check.ok(result, "Expected reviewed pixelart export");
  const png = readFileSync(join(folder, "sheet.png"));
  check.ok(png.equals(readFileSync(join(result.path, "sheet.png"))), "Mismatched exports");
  const sheet = PNG.sync.read(png),
    columns = Math.ceil(Math.sqrt(durations.length));
  for (let i = 0; i < durations.length; i++) {
    const img = renderer.frame(art, animation, i);
    for (let y = 0; y < art.height; y++) {
      const row = ((i % columns) * art.width + (Math.floor(i / columns) * art.height + y) * sheet.width) * 4;
      for (let x = 0; x < art.width; x++)
        check.equal(sheet.data.readUInt32LE(row + 4 * x), img.data[y * art.width + x]);
    }
  }
  const { master, stats } = mix(p, timeline);
  check.ok(wav(master).equals(readFileSync(join(folder, "sound.wav"))), "Stale sound export");
  check.ok(readFileSync(join(folder, "index.html"), "utf8").includes("sheet.png"));
  const events = JSON.parse(readFileSync(join(folder, "events.json"), "utf8"));
  check.deepEqual(events.preview.durations, durations);
  const marks = timeline.events.filter((e) => e.kind === "splash").map((e) => e.atMs);
  check.ok(marks.length, "Missing splash");
  if (automatic)
    for (const kind of ["rain", "fire", "splash"]) {
      check.ok(
        timeline.events.some((e) => e.automatic && e.kind === kind),
        "Missing automatic " + kind,
      );
    }
  const inspection = inspectClip(renderer, art, animation);
  check.equal(inspection.data?.empty.length, 0);
  return {
    folder,
    animation: result.path,
    videoFrames: durations.length,
    effects: effects.map((e) => e.kind),
    splashMs: marks,
    eventCount: timeline.events.length,
    ...stats,
  };
}
