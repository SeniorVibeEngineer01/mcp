import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { strict as check } from "node:assert";
import { validate } from "../src/music/project.js";
import { compose } from "../src/music/score.js";
import { render, wav } from "../src/music/audio.js";

export const musicPrompt =
  "Komponiere mit music eigenständig die warme, verspielte Musik für den 14-Sekunden-Standardclip von FarmingGame. Das Video zeigt Schwimmen, Sprung, Lager und Weltkarte. Lass Platz für den Sprecher. Prüfe die Fassung und liefere WAV, MIDI und einen Offline-Player. Nutze nur den Musik-MCP.";
export function verifyMusic(root: string) {
  const dir = join(root, "exports");
  const folder = readdirSync(dir)
    .map((name) => join(dir, name))
    .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs)
    .at(-1);
  check.ok(folder);
  const p = validate(JSON.parse(readFileSync(join(folder, "project.json"), "utf8")));
  check.equal(p.durationMs, 14000);
  check.deepEqual(
    p.cues.filter((c) => ["swim", "jump", "camp", "world"].includes(c.kind)).map((c) => c.atMs),
    [0, 4000, 7000, 11000],
  );
  check.ok(p.voiceover || p.duck?.length, "Missing speech arrangement");
  const c = compose(p);
  for (const [kind, atMs] of [
    ["ripple", 0],
    ["rise", 4000],
    ["land", 4690],
    ["resolve", 12500],
  ]) {
    check.equal(c.hits.find((h) => h.kind === kind)?.atMs, atMs, "Misaligned " + kind);
  }
  const m = render(p, c);
  const pcm = readFileSync(join(folder, "music.wav"));
  check.equal(pcm.length, 44 + 672000 * 4);
  check.ok(wav(m).equals(pcm), "Stale export");
  check.ok(readFileSync(join(folder, "index.html"), "utf8").includes("music.wav"));
  check.equal(readFileSync(join(folder, "music.mid")).toString("ascii", 0, 4), "MThd");
  return { folder, style: p.style, ...m.stats };
}
