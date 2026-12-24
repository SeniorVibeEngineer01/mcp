import { createHash } from "node:crypto";
import { clip, type Project, type Animation } from "./model.js";
import { previewFrames } from "./timing.js";
import { analyze, type Renderer } from "./render.js";
import { motion } from "./motion.js";
import { sceneAnalysis } from "./scene.js";
import { Raster } from "./pixels.js";
import { pixelSummary } from "./details.js";

type Evidence = { preview?: string; skeleton?: string; analysis?: string };
export type Check = keyof Evidence;

export function reviewFrames(key: string, a: Animation, focus: number[] = []) {
  const n = a.durations.length;
  const depthPaths = [
    ...Object.values(a.keys?.depth ?? {}),
    ...Object.values(a.keys?.boneZ ?? {}),
    ...Object.values(a.keys?.turn ?? {}),
    ...Object.values(a.keys?.ik3 ?? {}).map((path) => path.map((row) => row.slice(0, 4))),
  ];
  if ((!focus.length && !a.effects?.length && !a.action && !a.articulation && !depthPaths.length) || n <= 16)
    return previewFrames(key, n).frames;
  // Keep the seam and the start of even a single-frame effect in the contact sheet.
  const picked = new Set([0, n - 1]);
  for (const i of focus.slice(0, 4)) if (i >= 0 && i < n) picked.add(i);
  for (const path of depthPaths)
    if (path.length && picked.size < 10) {
      // Include a representative extreme, even with dense transition curves.
      const extreme = path.reduce((a, b) => (Math.abs(a.at(-1)!) >= Math.abs(b.at(-1)!) ? a : b));
      picked.add(extreme[0]);
    }
  if (a.action) {
    const { start, contact, follow, recovery, end, smears } = a.action;
    for (const i of [start, contact, follow, recovery, end, ...(smears ?? []).map((s) => s.frame)])
      if (picked.size < 16) picked.add(i);
  }
  for (const e of a.effects ?? []) if (picked.size < 16) picked.add(e.start ?? 0);
  for (const path of Object.values(a.articulation ?? {}))
    for (const k of path) if (picked.size < 16) picked.add(k.frame);
  for (const e of a.effects ?? [])
    if (picked.size < 16) picked.add(Math.floor(((e.start ?? 0) + (e.end ?? n - 1)) / 2));
  // Fill the widest remaining gaps for a balanced overview.
  while (picked.size < 16) {
    const ordered = [...picked].sort((a, b) => a - b);
    let mid = 0,
      gap = 0;
    for (let i = 1; i < ordered.length; i++) {
      const d = ordered[i] - ordered[i - 1];
      if (d > gap) {
        gap = d;
        mid = ordered[i - 1] + Math.floor(d / 2);
      }
    }
    picked.add(mid);
  }
  return [...picked].sort((a, b) => a - b);
}

// Fingerprint the rendered result, not the revision number. Unrelated edits and
// pixel-identical conversions do not invalidate a visual inspection.
export function inspectClip(r: Renderer, p: Project, key: string, includeAnalysis = true) {
  const a = clip(p, key);
  const pixels = createHash("sha256").update(JSON.stringify([p.width, p.height, a.durations]));
  const guides = r.hasSkeleton(p, key) ? createHash("sha256") : undefined;
  const clipping: number[] = [];
  const frames: Raster[] = [];
  for (let i = 0; i < a.durations.length; i++) {
    const f = r.frame(p, key, i);
    clipping.push(f.clipped);
    pixels.update(Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength));
    if (guides) {
      const overlay = r.overlay(new Raster(p.width, p.height), p, key, i);
      guides.update(Buffer.from(overlay.data.buffer, overlay.data.byteOffset, overlay.data.byteLength));
    }
    if (includeAnalysis) frames.push(f);
  }
  const preview = pixels.digest("hex");
  const data = includeAnalysis
    ? {
        ...analyze(frames),
        motion: motion(r, p, key),
        scene: sceneAnalysis(r, p, key),
        pixels: pixelSummary(r, p, key, frames),
      }
    : undefined;
  const signatures: Evidence = { preview };
  if (guides) signatures.skeleton = preview + guides.digest("hex");
  if (data)
    signatures.analysis = createHash("sha256").update(preview).update(JSON.stringify(data)).digest("hex");
  // Keep the durable protection independent of changes to advisory analysis heuristics.
  const integrity = createHash("sha256")
    .update(JSON.stringify([preview, signatures.skeleton, clipping]))
    .digest("hex");
  return { id: p.id + "/" + key, signatures, data, integrity };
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
