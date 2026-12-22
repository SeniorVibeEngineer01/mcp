import { mkdirSync, mkdtempSync, writeFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { parts, type Score } from "./project.js";
import { compose, type Composition } from "./score.js";
import { render, wav, waveform } from "./audio.js";
import { midi } from "./midi.js";
import { player } from "./player.js";

export function folder(parent: string, child: string) {
  const path = join(parent, child);
  mkdirSync(path, { recursive: true });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error("Expected a regular directory");
  return path;
}
export function summary(p: Score, c: Composition) {
  return {
    title: p.title,
    style: p.style,
    key: p.key,
    bpm: p.bpm,
    durationMs: p.durationMs,
    ending: p.ending,
    seed: p.seed,
    voiceover: p.voiceover,
    cues: p.cues,
    motif: c.motif,
    progression: c.chords,
    tracks: Object.fromEntries(parts.map((part) => [part, c.notes.filter((n) => n.part === part).length])),
  };
}

export function printScore(root: string, id: string, p: Score, mode: "review" | "export", stems = false) {
  const score = compose(p);
  const mix = render(p, score);
  const label = mode === "export" ? "exports" : "previews";
  const dir = mkdtempSync(join(folder(root, label), id + "-"));
  const audio = join(dir, "music.wav"),
    html = join(dir, "index.html");
  const outputs: Record<string, string> = { audio, html };
  const warnings: string[] = [];
  if (p.ending === "loop" && mix.stats.seamDbfs > -30) warnings.push("Check the loop point for a click.");
  if (mix.stats.monoLossDb < -3) warnings.push("Check the mix on a mono speaker.");
  if (mix.stats.rmsDbfs < -30) warnings.push("Low average level. Check the mix and speech windows.");
  const data = { ...summary(p, score), stats: mix.stats, hits: score.hits, warnings };
  writeFileSync(audio, wav(mix));
  if (mode === "export") {
    outputs.midi = join(dir, "music.mid");
    writeFileSync(outputs.midi, midi(p, score));
    outputs.score = join(dir, "score.json");
    writeFileSync(outputs.score, JSON.stringify({ ...data, notes: score.notes }, null, 2) + "\n");
    outputs.project = join(dir, "project.json");
    writeFileSync(outputs.project, JSON.stringify(p, null, 2) + "\n");
    if (stems)
      for (const part of parts) {
        const track = render(p, score, { part, masterGain: mix.masterGain });
        outputs[part] = join(dir, part + ".wav");
        writeFileSync(outputs[part], wav(track));
      }
  }
  writeFileSync(html, player(p, waveform(mix), mix.stats, mode === "export", stems));
  return { ...data, outputs };
}
