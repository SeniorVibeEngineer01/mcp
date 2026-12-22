import { z } from "zod";
import { animate, clip, ground, keys, posePlanState, type Project } from "./model.js";
import { insertArticulation, insertPoses, tweenRoll } from "./library.js";
import { times, timing, previewFrames } from "./timing.js";
import type { Renderer } from "./render.js";
import { Raster, rgba } from "./pixels.js";
import { png, preview } from "./export.js";

export const posePlanOptions = {
  stage: z
    .enum(["block", "breakdown", "tween", "preview"])
    .describe(
      "Block a new clip using saved poses, add or revise breakdowns, then tween. Preview reads an existing plan.",
    ),
  main: posePlanState.shape.main
    .optional()
    .describe("For block: usually 4–6 distinct frame numbers with saved pose names."),
  breakdowns: posePlanState.shape.breakdowns
    .optional()
    .describe("For breakdown: extra saved poses. Reuse an existing breakdown frame to revise it."),
  ...timing,
  interpolation: z.enum(["linear", "smooth"]).optional().describe("For tween only. Default linear."),
  ground: ground.optional(),
  locks: keys.shape.locks,
  replace: z.boolean().optional().describe("For block only. Replaces the entire destination clip."),
};
const schema = z.strictObject(posePlanOptions);
type Options = z.infer<typeof schema>;

function validateMarks(marks: { frame: number }[], n: number) {
  const seen = new Set<number>();
  for (const { frame } of marks) {
    if (frame >= n) throw Error("Pose outside timeline: " + frame + " (expected 0.." + (n - 1) + ")");
    if (seen.has(frame)) throw Error("Duplicate pose at frame " + frame);
    seen.add(frame);
  }
}

// The plan stores labels for the sheet. Ordinary animation keys are the snapshots.
// Never re-read older poses when a library entry is overwritten or a clip is refined.
export function posePlan(p: Project, key: string, input: Options) {
  const o = schema.parse(input);
  const { stage, main, breakdowns, locks, ground } = o;
  if (key === "base") throw Error("Choose a clip name other than base");
  if (
    stage !== "block" &&
    (main || o.replace || Object.keys(timing).some((k) => o[k as keyof Options] !== undefined))
  )
    throw Error("Only block takes main poses, timing or replace");
  if (stage !== "breakdown" && breakdowns) throw Error("Use stage breakdown to add intermediate poses");
  if (stage !== "tween" && o.interpolation) throw Error("Only tween takes interpolation");
  if (stage === "preview" && (ground || locks)) throw Error("Preview cannot change contacts");
  if (stage === "block") {
    if (p.animations[key] && !o.replace) throw Error("Clip exists. Use a new name or replace=true");
    if (!main) throw Error("Block requires main poses from save_pose");
    const durations = times(o, p);
    if (!durations) throw Error("Block requires frames, durations or durationMs");
    validateMarks(main, durations.length);
    main.sort((a, b) => a.frame - b.frame);
    const controls = insertPoses(
      p,
      key,
      main,
      { interpolation: "step", ...(locks ? { locks } : {}) },
      true,
      durations,
    );
    const articulation = insertArticulation(p, key, main, undefined, true);
    animate(p, key, { durations, ground, keys: controls, articulation }, true);
    p.animations[key].posePlan = { stage, main, breakdowns: [] };
    return;
  }
  const plan = clip(p, key).posePlan;
  if (!plan) throw Error("Create a pose plan with stage block first");
  if (stage === "preview") return;
  const n = p.animations[key].durations.length;
  if (stage === "breakdown") {
    if (!breakdowns?.length) throw Error("Provide at least one breakdown pose");
    validateMarks([...plan.main, ...breakdowns], n);
    const combined = new Map([...plan.breakdowns, ...breakdowns].map((stamp) => [stamp.frame, stamp]));
    const all = [...combined.values()].sort((a, b) => a.frame - b.frame);
    const next = posePlanState.parse({ ...plan, stage, breakdowns: all });
    const controls = insertPoses(p, key, breakdowns, { interpolation: "step", ...(locks ? { locks } : {}) });
    animate(p, key, { ground, keys: controls, articulation: insertArticulation(p, key, breakdowns) });
    p.animations[key].posePlan = next;
    return;
  }
  // Existing interpolation is time-based and wraps the last key to the first.
  // Leave the keys sparse so later animate calls can refine curves or draw layerCels.
  const roll = tweenRoll(p.animations[key], o.interpolation ?? "linear");
  animate(p, key, {
    ground,
    keys: {
      interpolation: o.interpolation ?? "linear",
      ...(roll ? { roll } : {}),
      ...(locks ? { locks } : {}),
    },
  });
  p.animations[key].posePlan = { ...plan, stage };
}

export function poseSheet(r: Renderer, p: Project, key: string) {
  const a = clip(p, key);
  const plan = a.posePlan;
  if (!plan) throw Error("No pose plan on " + key);
  const markers = [
    ...plan.main.map(({ frame }) => ({ frame, main: true })),
    ...plan.breakdowns.map(({ frame }) => ({ frame, main: false })),
  ].sort((a, b) => a.frame - b.frame);
  const images: Buffer[] = [];
  const sheets: { type: string; frames: number[]; cols: number }[] = [];
  const gap = 5,
    ink = rgba("151e2f"),
    main = rgba("f1e7c4"),
    breakdown = rgba("b5dbef");
  // Keep the main sheet together even when many breakdowns need their own sheets.
  const groups =
    markers.length <= 16 ? [markers] : [markers.filter((m) => m.main), markers.filter((m) => !m.main)];
  for (const group of groups)
    for (let j = 0; j < group.length; j += 16) {
      const chunk = group.slice(j, j + 16),
        cols = Math.ceil(Math.sqrt(chunk.length)),
        rows = Math.ceil(chunk.length / cols);
      const scale = Math.max(1, Math.min(7, Math.floor(1350 / Math.max(cols * p.width, rows * p.height))));
      const w = scale * p.width,
        h = scale * p.height;
      const out = new Raster((w + gap) * cols - gap, (h + gap) * rows - gap);
      out.data.fill(ink);
      for (const [i, mark] of chunk.entries()) {
        const img = r.frame(p, key, mark.frame);
        const ox = (i % cols) * (w + gap),
          oy = Math.floor(i / cols) * (h + gap);
        const bg = mark.main ? main : breakdown;
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            out.data[(oy + y) * out.w + ox + x] = img.get(Math.floor(x / scale), Math.floor(y / scale))
              ? ink
              : bg;
          }
      }
      images.push(png(out));
      sheets.push({ type: "silhouettes", frames: chunk.map((m) => m.frame), cols });
    }
  if (plan.stage === "tween") {
    const { frames } = previewFrames(key, a.durations.length);
    const color = preview(r, p, key, frames, {});
    images.push(color.image);
    sheets.push({ type: "color", frames, cols: color.cols });
  }
  return {
    data: {
      animation: key,
      ...plan,
      frames: a.durations.length,
      legend: "Cream: main, blue: breakdown. Read left to right.",
      sheets,
    },
    images,
  };
}
