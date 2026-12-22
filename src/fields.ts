import { z } from "zod";

export const name = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/)
  .refine((s) => !(s in Object.prototype) && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s), "Reserved name");
export const id = name.refine((s) => s === s.toLowerCase(), "Use lowercase project IDs");
export const coord = z.int().min(-2048).max(2048);
export const size = z.int().min(1).max(512);
// Publish numeric array items as well as a length. Some clients drop prefixItems for tuples.
export const point = z
  .array(coord)
  .length(2)
  .pipe(z.tuple([coord, coord]));
export const palette = z.record(z.string().regex(/^[a-zA-Z0-9]$/), z.string().regex(/^#?[0-9a-fA-F]{6}$/));
export const commands = z.array(z.string().min(1).max(8192)).max(2048);
export const index = z.int().min(0).max(179);
