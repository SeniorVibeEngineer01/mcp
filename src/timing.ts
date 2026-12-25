import { core } from "./core.js";
import { z } from "zod";
import { count, duration, type Project } from "./model.js";

export const budget = {
  durationMs: z.int().min(20).max(900000).describe("Total duration, rounded to the nearest 10 ms"),
  fps: z.number().positive().max(1000).optional().describe("Preferred fps for durationMs (default 12)"),
};
export const timing = {
  frames: count.optional(),
  ms: duration.optional().describe("Per frame, multiple of 10, default 100"),
  durations: z.array(duration).min(1).max(180).optional().describe("Per-frame ms instead of frames/ms"),
  ...budget,
  durationMs: budget.durationMs.optional(),
};

type Canvas = Pick<Project, "width" | "height">;
type Request = { durationMs: number; frames?: number; fps?: number; advanceX?: number; gait?: boolean };

// Round cumulative times, so a long clip never accumulates per-frame rounding errors.
export function planTiming(canvas: Canvas, request: Request) {
  const plan = core.planTiming(
    canvas.width,
    canvas.height,
    request.durationMs,
    !!request.gait,
    request.frames,
    request.fps,
  );
  const { frames, durations } = plan;
  const dx = request.advanceX;
  return {
    ...plan,
    ...(durations.every((n) => n === durations[0]) ? { ms: durations[0] } : {}),
    ...(dx === undefined
      ? {}
      : {
          advanceX: dx,
          distanceX: Math.round(frames * dx),
          stepsX: Array.from({ length: frames }, (_, i) => travel(dx, i, i + 1, frames)),
        }),
  };
}

// Pixel positions are integral even at fractional speed. Repeat the same steps every cycle.
export const travel = core.travel;

export function times(
  input: { durations?: number[]; frames?: number; ms?: number; durationMs?: number; fps?: number },
  canvas: Canvas,
  gait = false,
) {
  if (input.durationMs !== undefined) {
    if (input.durations || input.ms) throw Error("Use durationMs without durations or ms");
    const plan = planTiming(canvas, { ...input, durationMs: input.durationMs, gait });
    if (input.frames !== undefined && input.frames !== plan.frames)
      throw Error(
        "Incompatible frame count for duration. Try " + plan.frames + " frames or use plan_timing.",
      );
    return plan.durations;
  }
  if (input.fps !== undefined) throw Error("fps requires durationMs");
  if (input.durations && (input.frames || input.ms)) throw Error("Use durations OR frames and ms");
  if (input.ms && !input.frames) throw Error("ms requires frames");
  return input.durations ?? (input.frames ? Array<number>(input.frames).fill(input.ms ?? 100) : undefined);
}

export const frameChoice = z.union([z.int().nonnegative(), z.enum(["first", "middle", "last"])]);
export function previewFrames(
  key: string,
  n: number,
  requested?: z.infer<typeof frameChoice>[],
  multi = false,
) {
  if (!requested)
    return {
      frames: Array.from({ length: Math.min(n, 16) }, (_, i) =>
        n <= 16 ? i : Math.round((i * (n - 1)) / 15),
      ),
    };
  const indices = requested.map((v) =>
    v === "first" ? 0 : v === "middle" ? Math.floor(n / 2) : v === "last" ? n - 1 : v,
  );
  const skipped = indices.filter((i) => i >= n);
  const frames = indices.filter((i) => i < n);
  if (!frames.length || (!multi && skipped.length))
    throw Error(key + ": frame " + skipped[0] + " outside 0.." + (n - 1) + ". Use first, middle or last.");
  return { frames: [...new Set(frames)], ...(skipped.length ? { skipped } : {}) };
}
