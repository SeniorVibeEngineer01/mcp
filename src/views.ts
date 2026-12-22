import { z } from "zod";
import { id, name, point } from "./fields.js";
import type { Project } from "./model.js";

export const views = z
  .array(
    z.strictObject({
      direction: name.describe("Row label, e.g. front, side, back, upLeft."),
      project: id.optional().describe("Omit to use this project's clip."),
      animation: name,
      flip: z
        .boolean()
        .optional()
        .describe("Mirror the drawing and anchor. Supply separate clips for asymmetric views."),
      anchor: point
        .optional()
        .describe("Common registration point, default bottom center at the ground row."),
      phase: z
        .number()
        .min(-1)
        .max(1)
        .optional()
        .describe("Cycle offset, e.g. 0.5 puts the other foot forward."),
    }),
  )
  .min(2)
  .max(12);
export const sheets = z.record(name, views);
export function resolveViews(p: Project, rows: z.infer<typeof views>, load: (id: string) => Project) {
  if (new Set(rows.map((v) => v.direction)).size !== rows.length)
    throw Error("Duplicate direction in model sheet");
  const sources = new Map([[p.id, p]]);
  return rows.map((v) => {
    const id = v.project ?? p.id;
    const sprite = sources.get(id) ?? load(id);
    sources.set(id, sprite);
    const clip = sprite.animations[v.animation];
    if (!clip) throw Error("Missing view clip " + id + "/" + v.animation);
    const [sx, y] = v.anchor ?? [sprite.width >> 1, clip.ground?.y ?? sprite.height - 1];
    if (sx < 0 || y < 0 || sx >= sprite.width || y >= sprite.height)
      throw Error("Anchor outside view " + v.direction);
    const x = v.flip ? sprite.width - 1 - sx : sx;
    return { v, sprite, clip, x, y };
  });
}
