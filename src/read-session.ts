import { createHash } from "node:crypto";
import { deserialize, serialize } from "node:v8";
import { core } from "./core.js";
import type { Project } from "./model.js";
import { Renderer } from "./render.js";
import { inspectClip } from "./review.js";
import { parseProject } from "./store.js";

type Load = (key: string) => Project | Buffer;
type Inspection = ReturnType<typeof inspectClip>;
const revision = (p: Project | Buffer) =>
  createHash("sha256")
    .update(Buffer.isBuffer(p) ? p : JSON.stringify(p))
    .digest("hex");

class Snapshot {
  readonly versions = new Map<string, string>();
  readonly bank = new core.FrameBank(8 * 1024 * 1024);
  readonly reports = new Map<string, Inspection>();
  readonly previews = new Map<string, Inspection>();
  reportBytes = 0;
  private readonly documents = new Map<string, Buffer>();
  private available = 2_000_000;
  constructor(readonly project: string) {}

  // Only deserialize bytes we serialized in this process after validation.
  // Each consumer gets a separate object, including nested drawing commands.
  resolve(key: string, source: Project | Buffer, version: string): Project {
    const saved = this.documents.get(key);
    if (saved && this.versions.get(key) === version) return deserialize(saved);
    const project = Buffer.isBuffer(source) ? parseProject(source, key) : source;
    this.versions.set(key, version);
    if (Buffer.isBuffer(source) && source.length <= this.available) {
      const bytes = serialize(project);
      if (bytes.length <= this.available) {
        this.documents.set(key, bytes);
        this.available -= bytes.length;
      }
    }
    return project;
  }
}

// A session retains just one read-only project, including every dependency
// actually loaded for it. Never trust mtime, the root alone, or the absence
// of a local edit. Other MCP processes can change files between calls.
export class ReadSession {
  private last?: Snapshot;
  constructor(private load: Load) {}
  open(id: string, depth = false) {
    const root = this.load(id);
    const rootVersion = revision(root);
    const sources = new Map<string, { source: Project | Buffer; version: string }>();
    let cache = this.last;
    if (cache?.project !== id || cache.versions.get(id) !== rootVersion) cache = undefined;
    if (cache) {
      for (const [key, version] of cache.versions) {
        if (key === id) continue;
        try {
          const dependency = this.load(key);
          if (revision(dependency) === version) {
            sources.set(key, { source: dependency, version });
            continue;
          }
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
    const p = snapshot.resolve(id, root, rootVersion);
    const projects = new Map([[id, p]]);
    const renderer = new Renderer(
      (key) => {
        let dep = projects.get(key);
        if (!dep) {
          const known = sources.get(key);
          const source = known?.source ?? this.load(key);
          dep = snapshot.resolve(key, source, known?.version ?? revision(source));
          sources.delete(key);
          projects.set(key, dep);
        }
        return dep;
      },
      depth,
      { root: p, bank: snapshot.bank },
    );
    function inspect(key: string, full = true) {
      if (depth) throw Error("A depth preview cannot certify a clip");
      const hit = (full ? snapshot.reports : snapshot.previews).get(key);
      if (hit) return hit;
      const result = inspectClip(renderer, p, key, full);
      // Only a full inspection may certify analysis. A subsequent preview
      // needs the image and skeleton signatures, never the analysis report.
      if (snapshot.previews.size < 8) {
        const { id, integrity, signatures } = result;
        const { preview, skeleton } = signatures;
        snapshot.previews.set(key, {
          id,
          integrity,
          signatures: skeleton ? { preview, skeleton } : { preview },
          data: undefined,
        });
      }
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
