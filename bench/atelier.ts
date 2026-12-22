import { strict as check } from "node:assert";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { png } from "../src/export.js";
import { Renderer } from "../src/render.js";
import type { Store } from "../src/store.js";
import { inspectClip } from "../src/review.js";
import { modelSheet } from "../src/sheets.js";

export const atelierPrompt =
  "Zeichne mit dem pixelart-MCP eine Bäuerin mit Strohhut und wehendem Schal für FarmingGame in 48 × 48 Pixeln. Zeige sie von vorn, von der Seite und von hinten. Animiere, wie sie im warmen Abendlicht seitlich eine Karotte aus der Erde zieht. Achte auf die Hand beim Greifen. Prüfe das Ergebnis und liefere die Ansichten und den abspielbaren Ernteclip als Exporte. Nutze nur pixelart.";
export const atelierTechnical =
  " Technischer Test. Verwende für die Ernte ein Rig mit wechselnden Handzeichnungen und perspektivischer Verkürzung. Verwende außerdem drawings für eine mehrfach verwendete Zeichnung, lighting, action mit Verformung, secondary_motion, pixel_checks und model_sheet mit PNG-Export für die drei Richtungen.";

type Call = {
  tool: string;
  project?: string;
  error: boolean;
  result?: { animation: string; path: string; reviewed: boolean }[];
};
export function verifiedExports(store: Store, log: Call[]) {
  const exported = new Map<string, { animation: string; path: string; reviewed: boolean; project: string }>();
  for (const c of log)
    if (c.tool === "export" && !c.error && c.project)
      for (const result of c.result ?? [])
        exported.set(c.project + "/" + result.animation, { ...result, project: c.project });
  const r = new Renderer(store.load);
  return Array.from(exported.values(), ({ project, animation, path, reviewed }) => {
    const p = store.load(project),
      a = p.animations[animation];
    check.ok(reviewed, "Missing final review " + animation);
    const sheet = JSON.parse(readFileSync(join(path, "sheet.json"), "utf8"));
    check.equal(sheet.frames.length, a.durations.length);
    for (const [i, t] of a.durations.entries()) {
      const f = sheet.frames[i];
      check.equal(f.ms, t);
      check.ok(
        png(r.frame(p, animation, i)).equals(readFileSync(join(path, "frames", f.file))),
        "Stale frame " + animation + " " + i,
      );
    }
    return { project, animation, p, a, r };
  });
}
export function verifyAtelier(store: Store, log: Call[], technical: boolean) {
  const tools = new Set(log.filter((c) => !c.error).map((c) => c.tool));
  const used = ["drawings", "lighting", "action", "secondary_motion", "pixel_checks", "model_sheet"].filter(
    (k) => tools.has(k),
  );
  const reports = verifiedExports(store, log).map(({ project, animation, p, a, r }) => {
    const stats = inspectClip(r, p, animation).data!;
    const tracks = Object.values(a.articulation ?? {}).flat();
    return {
      project,
      animation,
      frames: a.durations.length,
      size: [p.width, p.height],
      empty: stats.empty,
      clipped: stats.clipped,
      hands: [...new Set(tracks.map((k) => k.hand).filter(Boolean))],
      shortened: tracks.some((k) => (k.upper ?? 1) < 1 || (k.lower ?? 1) < 1),
      deforms: a.action?.deform?.length ?? 0,
      lights: a.lights?.length ?? 0,
      links: p.placements?.length ?? 0,
      directions: Math.max(0, ...Object.values(p.sheets ?? {}).map((v) => v.length)),
    };
  });
  check.ok(
    reports.some((c) => c.frames > 1 && c.size.every((n) => n === 48)),
    "No animated 48x48 export",
  );
  const root = join(store.root, "exports");
  const models = readdirSync(root).flatMap((dir) => {
    const meta = join(root, dir, "model.json");
    if (!existsSync(meta)) return [];
    const { sheet, phases } = JSON.parse(readFileSync(meta, "utf8"));
    const saved = readFileSync(join(root, dir, "model.png"));
    const current = reports.some(({ project }) => {
      const p = store.load(project);
      if (!p.sheets?.[sheet] || p.sheets[sheet].length < 3) return false;
      const { atlas } = modelSheet(p, { sheet, phases, exportSheet: true }, store.load);
      return atlas && png(atlas).equals(saved);
    });
    return [{ sheet, current }];
  });
  const checks = {
    allTools: used.length === 6,
    hands: reports.some((c) => c.hands.length >= 2),
    shortening: reports.some((c) => c.shortened),
    deformation: reports.some((c) => c.deforms > 0),
    lighting: reports.some((c) => c.lights > 0),
    linked: reports.some((c) => c.links >= 2),
    views: models.some((m) => m.current),
  };
  return { technical, tools: used, reports, models, checks };
}
