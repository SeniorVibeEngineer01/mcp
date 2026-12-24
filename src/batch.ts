import { z } from "zod";
import type { Point } from "./bones.js";
import { screenPoint, viewFor } from "./camera.js";
import { detailOptions } from "./details.js";
import { detailTargets, trackDetails, type Sample, type Trace } from "./detail-track.js";
import { activeLimbs, joints } from "./limbs.js";
import { clip, coord, index, name, size, type Project } from "./model.js";
import { hex, rgba, type Raster, type Rect } from "./pixels.js";
import type { Renderer } from "./render.js";

const slot = z.int().min(0).max(15);
const region = z
  .array(coord)
  .length(4)
  .pipe(z.tuple([coord, coord, size, size]));
export const batchOptions = {
  start: index.optional().describe("First frame, inclusive. Default 0."),
  end: index.optional().describe("Last frame, inclusive. Default last clip frame."),
  step: z.int().min(1).max(180).optional().describe("Sample every nth frame. Default 1."),
  colors: z
    .array(z.string().regex(/^(?:#?[a-fA-F0-9]{6}|[a-zA-Z0-9])$/))
    .min(1)
    .max(16)
    .optional()
    .describe("Exact visible RRGGBB colors or local palette keys. Omit for all opaque pixels."),
  regions: z
    .array(region)
    .min(1)
    .max(8)
    .optional()
    .describe(
      "Color analysis windows [x,y,width,height] in screen pixels. Default entire canvas. Coordinates remain absolute.",
    ),
  layer: name
    .optional()
    .describe("Isolate one layer for colors. Incompatible with details, joints and actors."),
  actors: z
    .array(slot)
    .min(1)
    .max(16)
    .optional()
    .describe(
      "Zero-based actor indices. Report source frame, position and visible area even through overlaps.",
    ),
  joints: z
    .array(
      z.strictObject({
        limb: name,
        point: z.enum(["root", "joint", "end"]).optional(),
        actor: slot.optional(),
      }),
    )
    .min(1)
    .max(16)
    .optional()
    .describe(
      "Track a limb's root, joint or end (default) and visibility of the joint pixel. Set actor to query a sprite in a scene.",
    ),
  details: detailOptions.details,
  summaryOnly: z
    .boolean()
    .optional()
    .describe("Only totals, extents and motion ranges. Large responses automatically use this mode."),
};
const schema = z.strictObject(batchOptions);
type Options = z.infer<typeof schema>;

const precise = (n: number) => Math.round(n * 1000) / 1000;
type PixelRow = [number, number, number, number, number, number, number] | null;
type ActorRow = [number, number, number, number, number, number];
type DetailRow = [number | null, number | null, string, string?];

function motion(path: (Point | null)[], frames: number[]) {
  let first: number[] | null = null,
    last: number[] | null = null;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const [j, p] of path.entries()) {
    if (!p) continue;
    last = [frames[j], ...p];
    first ??= last;
    const prev = path[j - 1];
    if (!prev) continue;
    const dx = p[0] - prev[0],
      dy = p[1] - prev[1];
    minX = Math.min(minX, dx);
    maxX = Math.max(maxX, dx);
    minY = Math.min(minY, dy);
    maxY = Math.max(maxY, dy);
  }
  return {
    first,
    last,
    stepX: Number.isFinite(minX) ? [precise(minX), precise(maxX)] : null,
    stepY: Number.isFinite(minY) ? [precise(minY), precise(maxY)] : null,
  };
}

function areaSummary(rows: number[], frames: number[]) {
  const absent = rows.findIndex((count) => count === 0);
  return {
    pixelRange: [Math.min(...rows), Math.max(...rows)],
    absent: rows.filter((n) => !n).length,
    firstAbsent: absent < 0 ? null : frames[absent],
  };
}

function bounds(rows: PixelRow[]): Rect | null {
  const found = rows.filter((row): row is NonNullable<PixelRow> => row !== null);
  if (!found.length) return null;
  const x = Math.min(...found.map((r) => r[3])),
    y = Math.min(...found.map((r) => r[4]));
  return [
    x,
    y,
    Math.max(...found.map((r) => r[3] + r[5])) - x,
    Math.max(...found.map((r) => r[4] + r[6])) - y,
  ];
}

function detailSummary(samples: Sample[], frames: number[], summary: boolean) {
  const states: Record<string, number> = {};
  for (const s of samples) states[s.state] = (states[s.state] ?? 0) + 1;
  return {
    states,
    ...motion(
      samples.map((s) => s.at ?? null),
      frames,
    ),
    samples: summary
      ? undefined
      : samples.map(({ at, state, by }): DetailRow =>
          by ? [at?.[0] ?? null, at?.[1] ?? null, state, by] : [at?.[0] ?? null, at?.[1] ?? null, state],
        ),
  };
}

// Each region is scanned once per selected frame, regardless of the number of requested colors.
function areas(raster: Raster, [x, y, w, h]: Rect, colors: Map<number, number>) {
  const bins = Array.from({ length: colors.size || 1 }, () => ({
    n: 0,
    sx: 0,
    sy: 0,
    left: Infinity,
    top: Infinity,
    right: 0,
    bottom: 0,
  }));
  for (let v = y; v < y + h; v++)
    for (let u = x; u < x + w; u++) {
      const pixel = raster.data[v * raster.w + u];
      if (!pixel) continue;
      const bin = colors.size ? colors.get(pixel) : 0;
      if (bin === undefined) continue;
      const b = bins[bin];
      b.n++;
      b.sx += u;
      b.sy += v;
      b.left = Math.min(b.left, u);
      b.top = Math.min(b.top, v);
      b.right = Math.max(b.right, u);
      b.bottom = Math.max(b.bottom, v);
    }
  return bins.map(({ n, sx, sy, left, top, right, bottom }): PixelRow =>
    n ? [n, precise(sx / n), precise(sy / n), left, top, right - left + 1, bottom - top + 1] : null,
  );
}

export function inspectBatch(r: Renderer, p: Project, key: string, input: Options = {}) {
  const o = schema.parse(input);
  const a = clip(p, key);
  const start = o.start ?? 0,
    end = o.end ?? a.durations.length - 1,
    step = o.step ?? 1;
  if (end >= a.durations.length || start > end)
    throw Error("Choose start <= end within 0.." + (a.durations.length - 1));
  const frames: number[] = [],
    atMs: number[] = [];
  let totalMs = 0;
  a.durations.forEach((ms, i) => {
    if (i >= start && i <= end && (i - start) % step === 0) {
      frames.push(i);
      atMs.push(totalMs);
    }
    totalMs += ms;
  });
  const targets = o.details?.length ? detailTargets(r, p, key, o.details, false, false).targets : [];
  const actors = (o.actors ?? []).map((actor) => {
    const ref = a.actors?.[actor];
    if (!ref) throw Error("Unknown actor " + actor);
    return { actor, ref, play: r.playback(a, ref), rows: [] as ActorRow[] };
  });
  const paths = (o.joints ?? []).map(({ actor, limb, point = "end" }) => {
    const ref = actor === undefined ? undefined : a.actors?.[actor];
    if (actor !== undefined && !ref) throw Error("Unknown actor " + actor);
    const play = ref && r.playback(a, ref),
      sprite = play?.sprite ?? p,
      anim = ref?.animation ?? key;
    if (!activeLimbs(sprite, clip(sprite, anim)).has(limb))
      throw Error("Unknown or inactive limb " + limb + " in " + sprite.id + "/" + anim);
    return {
      actor,
      limb,
      point,
      ref,
      play,
      sprite,
      anim,
      owner: sprite.layers.findIndex((l) => l.name === limb) + 1,
      samples: [] as Sample[],
    };
  });
  if (
    new Set(o.actors).size !== actors.length ||
    new Set(paths.map((v) => [v.actor, v.limb, v.point].join("/"))).size !== paths.length
  )
    throw Error("Duplicate actor or joint");
  const count = targets.length + actors.length + paths.length;
  if (count && o.layer) throw Error("layer applies to colors only. Omit layer to analyze visibility.");
  const colors = new Map<number, number>();
  for (const request of o.colors ?? []) {
    const color = request.length === 1 ? p.palette[request] : request;
    if (!color) throw Error("Unknown palette key " + request);
    const value = rgba(color);
    if (colors.has(value)) throw Error("Duplicate color " + request);
    colors.set(value, colors.size);
  }
  const windows: Rect[] = o.regions ?? (o.colors || !count ? [[0, 0, p.width, p.height]] : []);
  const channels = colors.size || 1;
  if (count + channels * windows.length > 32)
    throw Error("Choose up to 32 tracks in total, counting each color in each region");
  const series = windows.flatMap((region) => {
    const [x, y, w, h] = region;
    if (x < 0 || y < 0 || x + w > p.width || y + h > p.height)
      throw Error("Region outside " + p.width + "x" + p.height + " canvas");
    return (colors.size ? [...colors.keys()].map(hex) : ["opaque"]).map((color) => ({
      region,
      color,
      rows: [] as PixelRow[],
    }));
  });

  function scan(image: Raster) {
    windows.forEach((rect, k) => {
      const bins = areas(image, rect, colors);
      bins.forEach((bin, idx) => series[k * channels + idx].rows.push(bin));
    });
  }

  function visit(i: number, root: Trace, scene: (slot?: number) => Trace) {
    scan(root.raster);
    if (actors.length) {
      const counts = new Uint32Array(16);
      for (const id of root.owners) if (id >= 65 && id <= 80) counts[id - 65]++;
      for (const { actor, play, rows } of actors) {
        const { x, y, frame } = play.samples[i];
        const at = screenPoint(viewFor(a, i, actor), [x, y]);
        rows.push([at[0], at[1], counts[actor], frame, x, y]);
      }
    }
    const poses = new Map<number | undefined, ReturnType<typeof joints>>();
    for (const { actor, ref, play, limb, point, sprite, anim, owner, samples } of paths) {
      const sample = play?.samples[i];
      let pose = poses.get(actor);
      if (!pose) {
        pose = joints(sprite, anim, sample?.frame ?? i, sample?.anchors);
        poses.set(actor, pose);
      }
      const local = pose.limbs.get(limb)?.[point];
      if (!local) {
        samples.push({ state: "hidden" });
        continue;
      }
      const [u, v] = local;
      const view = viewFor(a, i, actor ?? limb);
      const at = screenPoint(view, [
        (sample?.x ?? 0) + (ref?.flip ? sprite.width - 1 - u : u),
        (sample?.y ?? 0) + v,
      ]);
      const [x, y] = at,
        zoom = view?.zoom ?? 1;
      if (
        (actor !== undefined && (u < 0 || u >= sprite.width || v < 0 || v >= sprite.height)) ||
        x + zoom <= 0 ||
        x >= p.width ||
        y + zoom <= 0 ||
        y >= p.height
      ) {
        samples.push({ state: "clipped", at });
        continue;
      }
      const localOwner = actor === undefined ? owner : scene(actor).owners[v * sprite.width + u];
      let state: Sample["state"] = "erased";
      outer: for (let sy = Math.max(0, y); sy < Math.min(p.height, y + zoom); sy++)
        for (let sx = Math.max(0, x); sx < Math.min(p.width, x + zoom); sx++) {
          const idx = sy * p.width + sx;
          const top = root.owners[idx];
          if (localOwner === owner && top === (actor === undefined ? owner : 65 + actor)) {
            state = "visible";
            break outer;
          }
          if (top) state = "occluded";
        }
      samples.push({ state, at });
    }
  }

  const details = count
    ? trackDetails(r, p, key, targets, undefined, { indices: frames, collect: false, visit }).rows
    : [];
  if (!count) for (const i of frames) scan(r.frame(p, key, i, o.layer));
  function report(summary: boolean) {
    return {
      animation: key,
      size: [p.width, p.height],
      frameCount: a.durations.length,
      totalMs,
      frames,
      atMs,
      durations: frames.map((i) => a.durations[i]),
      layer: o.layer,
      summaryOnly: summary,
      units:
        "Screen px. first/last=[frame,x,y], stepX/Y=[min,max] between adjacent samples with positions, bounds=[left,top,width,height] over all samples.",
      layout: summary
        ? undefined
        : {
            colors: series.length
              ? "[pixels,centerX,centerY,left,top,width,height] or null for zero pixels"
              : undefined,
            actors: actors.length ? "[x,y,visiblePixels,sourceFrame,worldX,worldY]" : undefined,
            points:
              details.length || paths.length ? "[x,y,state,by?] (null coordinates if absent)" : undefined,
          },
      colors: series.map(({ color, region, rows }) => ({
        color,
        region,
        bounds: bounds(rows),
        ...areaSummary(
          rows.map((v) => v?.[0] ?? 0),
          frames,
        ),
        ...motion(
          rows.map((v) => (v ? [v[1], v[2]] : null)),
          frames,
        ),
        samples: summary ? undefined : rows,
      })),
      actors: actors.map(({ actor, ref, rows }) => ({
        actor,
        project: ref.project,
        animation: ref.animation,
        ...areaSummary(
          rows.map((v) => v[2]),
          frames,
        ),
        ...motion(
          rows.map((v) => [v[0], v[1]]),
          frames,
        ),
        samples: summary ? undefined : rows,
      })),
      joints: paths.map(({ actor, limb, point, samples }) => ({
        actor,
        limb,
        point,
        ...detailSummary(samples, frames, summary),
      })),
      details: details.map(({ target, samples }) => ({
        name: target.name,
        layer: target.layer,
        actor: target.actor,
        ...detailSummary(samples, frames, summary),
      })),
      note: undefined as string | undefined,
    };
  }
  const result = report(!!o.summaryOnly);
  if (!o.summaryOnly && Buffer.byteLength(JSON.stringify(result)) > 24_000) {
    const summary = report(true);
    summary.note =
      "Samples omitted to limit the response. All requested frames were measured. Use fewer tracks or narrow start/end.";
    return summary;
  }
  return result;
}
