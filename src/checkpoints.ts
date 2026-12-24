import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { directory } from "./store.js";
import { id, name, projectSchema, type Project } from "./model.js";
import { Renderer } from "./render.js";
import { inspectClip } from "./review.js";

type Load = (key: string) => Project;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const checkpointId = z.union([z.literal("start"), z.uuid()]);
const record = z.strictObject({
  project: id,
  checkpoint: z.uuid(),
  created: z.string(),
  label: z.string().max(120),
  kind: z.enum(["start", "manual", "export", "beforeRestore", "beforeUnlock", "lock"]),
  sources: z.record(id, digest),
});
type Kind = z.infer<typeof record>["kind"];
const locks = z.record(name, z.strictObject({ checkpoint: z.uuid(), integrity: digest }));
type Locks = z.infer<typeof locks>;
const fingerprint = (text: string) => createHash("sha256").update(text).digest("hex");
function read(file: string) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 2_000_000) throw Error("Invalid checkpoint file");
  return readFileSync(file, "utf8");
}

function references(p: Project) {
  const keys = new Set<string>();
  for (const a of Object.values(p.animations)) for (const actor of a.actors ?? []) keys.add(actor.project);
  for (const place of p.placements ?? []) if (place.source) keys.add(place.source);
  for (const views of Object.values(p.sheets ?? {}))
    for (const v of views) if (v.project) keys.add(v.project);
  return keys;
}

function summary({ sources, ...meta }: z.infer<typeof record>) {
  return { ...meta, linked: Object.keys(sources).filter((k) => k !== meta.project) };
}

// Immutable manifests point at deduplicated JSON objects. A stored scene always
// compares against the actor and drawing versions at capture time.
export class ProjectArchive {
  private starts = new Map<string, string>();
  constructor(
    private root: string,
    private load: Load,
  ) {}
  private manifests(project: string) {
    return directory(directory(this.root, ".checkpoints"), id.parse(project));
  }
  private object(hash: string) {
    return join(directory(directory(this.root, ".checkpoints"), ".objects"), digest.parse(hash) + ".json");
  }
  start(project: string) {
    return this.starts.get(project);
  }
  begin(project: string, load: Load = this.load) {
    if (!this.starts.has(project))
      this.starts.set(project, this.save(project, "start", "", [], load).checkpoint);
    return this.starts.get(project)!;
  }
  save(project: string, kind: Kind = "manual", label = "", extra: string[] = [], load: Load = this.load) {
    const files: Record<string, string> = {};
    const queue = new Set([id.parse(project), ...extra]);
    for (const key of queue) {
      const p = load(key);
      const text = JSON.stringify(p);
      const hash = fingerprint(text);
      const file = this.object(hash);
      if (!existsSync(file)) writeFileSync(file, text, { flag: "wx" });
      else if (fingerprint(read(file)) !== hash) throw Error("Damaged checkpoint object for " + key);
      files[key] = hash;
      for (const dependency of references(p)) queue.add(dependency);
    }
    const meta = record.parse({
      project,
      checkpoint: randomUUID(),
      label,
      created: new Date().toISOString(),
      kind,
      sources: files,
    });
    const text = JSON.stringify(meta);
    if (Buffer.byteLength(text) > 2_000_000) throw Error("Checkpoint manifest too large");
    writeFileSync(join(this.manifests(project), meta.checkpoint + ".json"), text, { flag: "wx" });
    return summary(meta);
  }
  private metadata(project: string, ref: string) {
    const key = checkpointId.parse(ref) === "start" ? this.start(project) : ref;
    if (!key) throw Error("No baseline yet. The first edit saves one automatically.");
    const file = join(this.manifests(project), key + ".json");
    if (!existsSync(file)) throw Error("Unknown checkpoint for " + project);
    const meta = record.parse(JSON.parse(read(file)));
    if (meta.project !== project || meta.checkpoint !== key || !meta.sources[project])
      throw Error("Inconsistent checkpoint");
    return meta;
  }
  list(project: string) {
    return readdirSync(this.manifests(project))
      .filter((f) => f.endsWith(".json"))
      .map((f) => summary(this.metadata(project, f.slice(0, -5))))
      .sort((a, b) => b.created.localeCompare(a.created));
  }
  open(project: string, ref: string) {
    const meta = this.metadata(project, ref);
    const cache = new Map<string, Project>();
    const load: Load = (key) => {
      const known = cache.get(key);
      if (known) return known;
      const hash = meta.sources[id.parse(key)];
      if (!hash) throw Error("Project not present in checkpoint: " + key);
      const text = read(this.object(hash));
      if (fingerprint(text) !== hash) throw Error("Damaged checkpoint object for " + key);
      const p = projectSchema.parse(JSON.parse(text));
      if (p.id !== key) throw Error("Inconsistent checkpoint project");
      cache.set(key, p);
      return p;
    };
    return { meta: summary(meta), load };
  }

  private lockFile(key: string) {
    return join(directory(this.root, ".protected"), id.parse(key) + ".json");
  }
  private readLocks(project: string): Locks {
    if (!existsSync(join(this.root, ".protected"))) return {};
    const file = this.lockFile(project);
    return existsSync(file) ? locks.parse(JSON.parse(read(file))) : {};
  }
  private writeLocks(project: string, state: Locks) {
    const file = this.lockFile(project);
    if (!Object.keys(state).length) {
      rmSync(file, { force: true });
      return;
    }
    const tmp = file + "." + randomUUID();
    try {
      writeFileSync(tmp, JSON.stringify(locks.parse(state)), { flag: "wx" });
      renameSync(tmp, file);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  protected(project: string) {
    return Object.fromEntries(Object.entries(this.readLocks(project)).map(([key, v]) => [key, v.checkpoint]));
  }
  lock(project: string, clips: Record<string, string>, kind: "export" | "lock") {
    const state = this.readLocks(project);
    for (const [key, value] of Object.entries(clips)) {
      if (state[key] && state[key].integrity !== value)
        throw Error("Protected clip differs: " + project + "/" + key);
    }
    const added = Object.keys(clips).filter((k) => !state[k]);
    if (added.length) {
      const point = this.save(project, kind, added.join(", ").slice(0, 120));
      for (const key of added) state[key] = { checkpoint: point.checkpoint, integrity: clips[key] };
      this.writeLocks(project, state);
    }
    return this.protected(project);
  }
  unlock(project: string, keys: string[]) {
    const state = this.readLocks(project);
    for (const k of keys) if (!state[k]) throw Error("Not protected: " + project + "/" + k);
    const backup = this.save(project, "beforeUnlock", keys.join(", ").slice(0, 120));
    for (const k of keys) delete state[k];
    this.writeLocks(project, state);
    return { backup, protected: this.protected(project) };
  }

  // Check all affected exports against the proposed state BEFORE creating
  // an undo record. Shared palettes, actor sprites and linked drawings count.
  assertAllowed(changed: Set<string>, load: Load) {
    if (!existsSync(join(this.root, ".protected"))) return;
    const roots = readdirSync(directory(this.root, ".protected")).filter((f) => f.endsWith(".json"));
    for (const file of roots) {
      const key = id.parse(file.slice(0, -5));
      // A removed project has no live output. Keep its locks for recovery.
      if (!changed.has(key) && !existsSync(join(this.root, key + ".json"))) continue;
      const state = this.readLocks(key);
      const p = load(key);
      const r = new Renderer(load);
      const affected = (q: Project) =>
        changed.has(q.id) || q.placements?.some((d) => d.source && changed.has(d.source));
      for (const [k, protection] of Object.entries(state)) {
        if (
          !affected(p) &&
          !p.animations[k]?.actors?.some(
            (actor) =>
              changed.has(actor.project) ||
              (existsSync(join(this.root, actor.project + ".json")) && affected(load(actor.project))),
          )
        )
          continue;
        const message =
          "Protected clip " +
          key +
          "/" +
          k +
          ". Edit another clip or use protection with action=unlock only for an intentional revision. Checkpoint " +
          protection.checkpoint;
        if (!p.animations[k]) throw Error(message);
        let signature;
        try {
          signature = inspectClip(r, p, k, false).integrity;
        } catch (e) {
          throw Error(message + " (" + (e as Error).message + ")");
        }
        if (signature !== protection.integrity) throw Error(message);
      }
    }
  }
}
