import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { png } from "../export.js";
import { Raster } from "../pixels.js";
import { wav, waveform } from "../music/audio.js";
import { directory } from "../store.js";
import { mix } from "./mix.js";
import { player, type PlayerData } from "./player.js";
import { synth } from "./synth.js";
import type { Project, Timeline } from "./project.js";
import type { Prepared } from "./sync.js";

function sheet({ art, animation, renderer, durations }: NonNullable<Prepared["visual"]>) {
  const { width, height } = art;
  const columns = Math.ceil(Math.sqrt(durations.length));
  const raster = new Raster(columns * width, Math.ceil(durations.length / columns) * height);
  durations.forEach((_, i) =>
    raster.blit(renderer.frame(art, animation, i), (i % columns) * width, Math.floor(i / columns) * height),
  );
  return { bytes: png(raster), preview: { png: "sheet.png", columns, width, height, durations } };
}
export function summary(project: string, p: Project, t: Timeline, offset = 0) {
  const { events, durationMs, warnings } = t;
  return {
    project,
    title: p.title,
    clip: p.clip,
    seed: p.seed,
    loop: p.loop,
    durationMs,
    count: events.length,
    events: events.slice(offset, offset + 48),
    nextOffset: offset + 48 < events.length ? offset + 48 : undefined,
    warnings: warnings.slice(0, 12),
  };
}
type Options = { stems?: boolean; individual?: boolean };
export function publish(root: string, project: string, p: Project, prepared: Prepared, options?: Options) {
  const { timeline, visual } = prepared;
  const { events, durationMs } = timeline;
  if (options?.individual && events.length > 64)
    throw Error("Individual files support up to 64 cues. Export grouped stems instead.");
  const { master, actions, ambience, stats } = mix(p, timeline);
  const warnings = [...timeline.warnings];
  if (stats.monoLossDb < -3) warnings.push("Check mono compatibility.");
  if (stats.rmsDbfs < -38) warnings.push("Very quiet mix or gaps between cues.");
  if (stats.masterGainDb < -6) warnings.push("Strong overlapping peaks. Lower busy groups.");
  const art = visual && sheet(visual);
  const dir = mkdtempSync(join(directory(root, options ? "exports" : "previews"), project + "-"));
  const outputs: Record<string, string> = {};
  const save = (key: string, file: string, data: Buffer | string) => {
    const path = join(dir, file);
    writeFileSync(path, data, { flag: "wx" });
    outputs[key] = path;
  };
  const tracks: NonNullable<PlayerData["tracks"]> = [];
  save("audio", "sound.wav", wav(master));
  if (art) save("sheet", art.preview.png, art.bytes);
  if (options) {
    const files = new Map<string, string>();
    if (options.stems) {
      for (const [key, label, signal] of [
        ["actions", "Einzeleffekte", actions],
        ["ambience", "Umgebung", ambience],
      ] as const) {
        save(key, key + ".wav", wav(signal));
        tracks.push({ label, file: key + ".wav" });
      }
    }
    if (options.individual) {
      outputs.takes = directory(dir, "takes");
      for (const [i, e] of events.entries()) {
        const file = "takes/" + String(i + 1).padStart(3, "0") + "-" + e.kind + ".wav";
        writeFileSync(join(dir, file), wav(synth(e.kind, e.durationMs, e.seed, e.pitch, e.bed)));
        tracks.push({ label: e.id + " · " + e.kind, file });
        files.set(e.id, file);
      }
    }
    save("project", "project.json", JSON.stringify(p, null, 2) + "\n");
    save(
      "events",
      "events.json",
      JSON.stringify(
        {
          stats,
          warnings,
          loop: p.loop,
          clip: p.clip,
          preview: art?.preview,
          events: events.map((e) => ({ ...e, sample: e.atMs * 48, file: files.get(e.id) })),
        },
        null,
        2,
      ) + "\n",
    );
  }
  save(
    "html",
    "index.html",
    player({
      title: p.title,
      durationMs,
      loop: p.loop,
      peaks: waveform(master),
      events,
      peakDbfs: stats.peakDbfs,
      rmsDbfs: stats.rmsDbfs,
      tracks,
      download: !!options,
      preview: art?.preview,
    }),
  );
  return { ...summary(project, p, timeline), stats, warnings: warnings.slice(0, 12), outputs };
}
