import { z } from "zod";
import { clip, coord, index, name, type Project } from "./model.js";
export const keyEdit = z.strictObject({
  channel: z.enum(["bones", "ik", "fk", "targets", "tracks"]),
  name,
  frame: index,
  value: z
    .union([z.array(coord).min(2).max(3), z.literal(false), z.null()])
    .describe("Values without frame. null deletes a sparse key, false hides a tracked layer."),
});
export type KeyEdit = z.infer<typeof keyEdit>;
export const edits = z.array(keyEdit).min(1).max(540);
export function patchKeys(p: Project, key: string, changes: KeyEdit[]) {
  if (key === "base") throw Error("Edit base via rig or draw");
  const a = clip(p, key),
    n = a.durations.length;
  for (const { channel, name, frame, value } of changes) {
    if (frame >= n) throw Error("Frame outside " + key + " 0.." + (n - 1));
    if (channel === "tracks" || channel === "targets") {
      const path = a[channel]?.[name];
      if (!path || value === null) throw Error("Choose an existing track or target and a replacement value");
      // Unroll a repeating pattern so that the requested occurrence alone changes.
      if (channel === "tracks") {
        const curve = Array.from({ length: n }, (_, i) => path[i % path.length]);
        curve[frame] = value;
        a.tracks[name] = curve;
      } else {
        if (!value) throw Error("A limb target must be coordinates");
        const curve = a.targets![name];
        a.targets![name] = Array.from({ length: n }, (_, i) =>
          i === frame ? value : curve[i % curve.length],
        );
      }
      continue;
    }
    const path = a.keys?.[channel]?.[name];
    if (!path)
      throw Error("Missing " + channel + " curve for " + name + ". Use animate to create or change drivers.");
    const found = path.findIndex((k) => k[0] === frame);
    if (value === false) throw Error("Only tracks support false");
    if (value === null) {
      if (found < 0 || path.length === 1) throw Error("Delete an existing key and retain at least one key");
      path.splice(found, 1);
    } else if (found >= 0) path[found] = [frame, ...value];
    else {
      path.push([frame, ...value]);
      path.sort((u, v) => u[0] - v[0]);
    }
  }
}
