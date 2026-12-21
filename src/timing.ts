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
  const ticks = Math.round(request.durationMs / 10);
  const durationMs = ticks * 10;
  const stride = request.gait ? 2 : 1;
  const minFrames = Math.ceil(Math.max(request.gait ? 6 : 1, ticks / 500) / stride) * stride;
  const maxFrames =
    Math.floor(
      Math.min(request.gait ? 60 : 180, 18_000_000 / (canvas.width * canvas.height), ticks / 2) / stride,
    ) * stride;
  if (minFrames > maxFrames)
    throw Error("Duration outside frame or pixel budget. Change duration or canvas size.");
  if (request.frames !== undefined && request.fps !== undefined) throw Error("Choose frames or fps");
  const preferred = request.frames ?? (durationMs * (request.fps ?? 12)) / 1000;
  const frames = Math.max(minFrames, Math.min(maxFrames, Math.round(preferred / stride) * stride));
  const tick = (i: number) => Math.round((i * ticks) / frames);
  const durations = Array.from({ length: frames }, (_, i) => (tick(i + 1) - tick(i)) * 10);
  const dx = request.advanceX;
  return {
    frames,
    durationMs,
    fps: (frames * 1000) / durationMs,
    minFrames,
    maxFrames,
    ...(durations.every((n) => n === durations[0]) ? { ms: durations[0] } : {}),
    durations,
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
export function travel(speed: number, from: number, to: number, n: number) {
  const pos = (i: number) => Math.floor(i / n) * Math.round(n * speed) + Math.round((i % n) * speed);
  return pos(to) - pos(from);
}

// stepsX[i] moves the world from sample i to sample i+1, including the loop boundary.
export function distance(
  ground: { advanceX?: number; stepsX?: number[] } | undefined,
  from: number,
  to: number,
  n: number,
) {
  if (ground?.stepsX) {
    let x = 0;
    for (let i = from; i < to; i++) x += ground.stepsX[i % n];
    return x;
  }
  return ground?.advanceX !== undefined ? travel(ground.advanceX, from, to, n) : undefined;
}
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
