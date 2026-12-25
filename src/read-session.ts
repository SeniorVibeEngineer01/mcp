import { createHash } from "node:crypto";
import { core } from "./core.js";
import type { Project } from "./model.js";
import { Renderer } from "./render.js";
import { inspectClip } from "./review.js";

type Load = (key: string) => Project;
type Inspection = ReturnType<typeof inspectClip>;
const revision = (p: Project) => createHash("sha256").update(JSON.stringify(p)).digest("hex");

class Snapshot {
  readonly versions = new Map<string, string>();
  readonly bank = new core.FrameBank(8 * 1024 * 1024);
  readonly reports = new Map<string, Inspection>();
  reportBytes = 0;
  constructor(readonly project: string) {}
}

// A session retains just one read-only project, including every dependency
// actually loaded for it. Never trust mtime, the root alone, or the absence
// of a local edit. Other MCP processes can change files between calls.
export class ReadSession {
  private last?: Snapshot;
  constructor(private load: Load) {}
  open(id: string, depth = false) {
    const p = this.load(id);
    const projects = new Map([[id, p]]);
    const rootVersion = revision(p);
    let cache = this.last;
    if (cache?.project !== id || cache.versions.get(id) !== rootVersion) cache = undefined;
    if (cache) {
      for (const [key, version] of cache.versions) {
        if (key === id) continue;
        try {
          const dependency = this.load(key);
          projects.set(key, dependency);
          if (revision(dependency) === version) continue;
        } catch {
          // A different clip may not need this dependency. Reload it on demand.
        }
        cache = undefined;
        break;
      }
    }
    if (!cache && this.last) {
      this.last.bank.release();
      this.last.reports.clear();
    }
    const snapshot = (this.last = cache ?? new Snapshot(id));
    snapshot.versions.set(id, rootVersion);
    const renderer = new Renderer(
      (key) => {
        let dep = projects.get(key);
        if (!dep) {
          dep = this.load(key);
          projects.set(key, dep);
        }
        if (!snapshot.versions.has(key)) snapshot.versions.set(key, revision(dep));
        return dep;
      },
      depth,
      { root: p, bank: snapshot.bank },
    );
    function inspect(key: string, full = true) {
      if (depth) throw Error("A depth preview cannot certify a clip");
      const hit = snapshot.reports.get(key);
      if (hit && full) return hit;
      const result = inspectClip(renderer, p, key, full);
      if (full && snapshot.reports.size < 8) {
        const bytes = Buffer.byteLength(JSON.stringify(result));
        if (snapshot.reportBytes + bytes <= 1_000_000) {
          snapshot.reports.set(key, result);
          snapshot.reportBytes += bytes;
        }
      }
      return result;
    }
    return { p, renderer, inspect };
  }
}
