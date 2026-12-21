import { createHash } from "node:crypto";
import { clip, type Project } from "./model.js";
import { analyze, type Renderer } from "./render.js";
import { motion } from "./motion.js";
import { sceneAnalysis } from "./scene.js";
import { Raster } from "./pixels.js";

type Evidence = { preview?: string; skeleton?: string; analysis?: string };
export type Check = keyof Evidence;

// Fingerprint the rendered result, not the revision number. Unrelated edits and
// pixel-identical conversions do not invalidate a visual inspection.
export function inspectClip(r: Renderer, p: Project, key: string, includeAnalysis = true) {
  const a = clip(p, key);
  const pixels = createHash("sha256").update(JSON.stringify([p.width, p.height, a.durations]));
  const guides = r.hasSkeleton(p, key) ? createHash("sha256") : undefined;
  const frames: Raster[] = [];
  for (let i = 0; i < a.durations.length; i++) {
    const f = r.frame(p, key, i);
    pixels.update(Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength));
    if (guides) {
      const overlay = r.overlay(new Raster(p.width, p.height), p, key, i);
      guides.update(Buffer.from(overlay.data.buffer, overlay.data.byteOffset, overlay.data.byteLength));
    }
    if (includeAnalysis) frames.push(f);
  }
  const preview = pixels.digest("hex");
  const data = includeAnalysis
    ? { ...analyze(frames), motion: motion(r, p, key), scene: sceneAnalysis(r, p, key) }
    : undefined;
  const signatures: Evidence = { preview };
  if (guides) signatures.skeleton = preview + guides.digest("hex");
  if (data)
    signatures.analysis = createHash("sha256").update(preview).update(JSON.stringify(data)).digest("hex");
  return { id: p.id + "/" + key, signatures, data };
}

type Inspection = ReturnType<typeof inspectClip>;
// Proof of tool use in this MCP session. A returned image is not a judgment of quality.
export class Reviews {
  private entries = new Map<string, Evidence>();
  record(item: Inspection, only?: Check) {
    const evidence = this.entries.get(item.id) ?? {};
    if (only) evidence[only] = item.signatures[only];
    else Object.assign(evidence, item.signatures);
    this.entries.set(item.id, evidence);
  }
  missing(item: Inspection) {
    const evidence = this.entries.get(item.id);
    return (Object.keys(item.signatures) as Check[]).filter((k) => evidence?.[k] !== item.signatures[k]);
  }
}
