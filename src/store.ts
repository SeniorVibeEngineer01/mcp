import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { id, projectSchema, validate, type Project } from "./model.js";
import { ProjectArchive } from "./checkpoints.js";

export function directory(root: string, child: string) {
  const path = join(root, child);
  if (!existsSync(path)) mkdirSync(path);
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error("Expected a local directory");
  return path;
}

function readBytes(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 2_000_000) throw Error("Expected a local project file under 2 MB");
  const bytes = readFileSync(path);
  if (bytes.length > 2_000_000) throw Error("Expected a local project file under 2 MB");
  return bytes;
}

function decode(bytes: Buffer) {
  return projectSchema.parse(JSON.parse(bytes.toString("utf8")));
}

export function parseProject(bytes: Buffer, key: string): Project {
  const p = decode(bytes);
  if (p.id !== key) throw Error("Inconsistent project id");
  return p;
}

export class Store {
  readonly root: string;
  readonly archive: ProjectArchive;
  constructor(path: string) {
    this.root = resolve(path);
    mkdirSync(this.root, { recursive: true });
    this.archive = new ProjectArchive(this.root, this.load);
  }
  list() {
    return readdirSync(this.root)
      .filter((s) => s.endsWith(".json") && id.safeParse(s.slice(0, -5)).success)
      .map((s) => s.slice(0, -5))
      .sort();
  }
  private file(key: string) {
    return join(this.root, id.parse(key) + ".json");
  }
  readSource = (key: string): Buffer => {
    const f = this.file(key);
    if (!existsSync(f)) throw Error("Project not found: " + key);
    return readBytes(f);
  };
  load = (key: string): Project => parseProject(this.readSource(key), key);
  private history(key: string) {
    const dir = directory(directory(this.root, ".undo"), id.parse(key));
    const files = readdirSync(dir)
      .filter((s) => /^\d{10}\.json$/.test(s))
      .sort()
      .map((f) => join(dir, f));
    return { dir, files };
  }
  previous(key: string, steps = 1) {
    if (!Number.isInteger(steps) || steps < 1 || steps > 20) throw Error("Choose 1 to 20 revisions back");
    const f = this.history(key).files.at(-steps);
    if (!f) throw Error("No earlier revision at offset " + steps);
    const previous = decode(readBytes(f));
    if (previous.id !== key) throw Error("Invalid revision");
    return previous;
  }
  private content(p: Project) {
    const text = JSON.stringify(p, null, 2) + "\n";
    if (Buffer.byteLength(text) > 2_000_000) throw Error("Maximum project size 2 MB");
    return text;
  }
  // Validate a complete restore against the proposed graph, not half-restored live
  // dependencies. Normal edits, optimizations and undo all use the same guard.
  private commit(projects: Project[], undo = false, restore?: string) {
    const staged = new Map<string, Project>();
    const current = new Map<string, Project>();
    for (const p of projects) {
      const prev = restore && !existsSync(this.file(p.id)) ? undefined : this.load(p.id);
      const parsed = projectSchema.parse(p);
      if (JSON.stringify(prev) === JSON.stringify(parsed)) continue;
      staged.set(p.id, parsed);
      if (prev) current.set(p.id, prev);
    }
    if (!staged.size) return;
    const cache = new Map(staged);
    const load = (key: string) => {
      if (!cache.has(key)) cache.set(key, this.load(key));
      return cache.get(key)!;
    };
    for (const p of staged.values()) validate(p, load);
    this.archive.assertAllowed(new Set(staged.keys()), load);
    const writes = Array.from(staged, ([key, p]) => {
      const target = this.file(key);
      const { dir, files } = this.history(key);
      const next = files.length ? Number(files.at(-1)!.slice(-15, -5)) + 1 : 1;
      return {
        target,
        tmp: target + "." + randomUUID(),
        history: join(dir, String(next).padStart(10, "0") + ".json"),
        prune: current.has(key) && files.length >= 20 ? files[0] : undefined,
        content: this.content(p),
        prev: current.get(key),
      };
    });
    // Preserve all live versions. Only fill missing links in the backup with
    // their verified snapshots so it can also be opened independently.
    const before = (key: string) => current.get(key) ?? load(key);
    for (const key of current.keys()) this.archive.begin(key, before);
    const backup =
      restore && current.size
        ? this.archive.save(restore, "beforeRestore", "", [...staged.keys()], before)
        : undefined;
    const histories: string[] = [];
    let done = 0;
    try {
      for (const row of writes) {
        writeFileSync(row.tmp, row.content, { flag: "wx" });
        if (!undo && row.prev) {
          writeFileSync(row.history, JSON.stringify(row.prev), { flag: "wx" });
          histories.push(row.history);
        }
      }
      for (const row of writes) {
        renameSync(row.tmp, row.target);
        done++;
      }
    } catch (error) {
      for (const row of writes.slice(0, done)) {
        if (!row.prev) {
          unlinkSync(row.target);
          continue;
        }
        writeFileSync(row.tmp, this.content(row.prev), { flag: "wx" });
        renameSync(row.tmp, row.target);
      }
      for (const file of histories) unlinkSync(file);
      throw error;
    } finally {
      for (const row of writes) if (existsSync(row.tmp)) unlinkSync(row.tmp);
    }
    if (!undo) for (const row of writes) if (row.prune) unlinkSync(row.prune);
    return backup;
  }
  create(p: Project) {
    const target = this.file(p.id);
    if (existsSync(target)) throw Error("Project exists, use inspect or edit");
    const content = this.content(p);
    validate(projectSchema.parse(p), this.load);
    this.archive.assertAllowed(new Set([p.id]), (key) => (key === p.id ? p : this.load(key)));
    writeFileSync(target, content, { flag: "wx" });
    return p;
  }
  change(key: string, update: (p: Project) => void) {
    const p = this.load(key);
    update(p);
    if (p.id !== key) throw Error("Cannot change project identity");
    this.commit([p]);
    return p;
  }
  undo(key: string) {
    const f = this.history(key).files.at(-1);
    if (!f) throw Error("No earlier revision");
    const previous = decode(readBytes(f));
    if (previous.id !== key) throw Error("Invalid revision");
    this.commit([previous], true);
    unlinkSync(f);
    return previous;
  }
  restore(project: string, checkpoint: string, includeLinked?: boolean, preview = false) {
    const { meta, load } = this.archive.open(project, checkpoint);
    const missing: string[] = [];
    const difference = [project, ...meta.linked].filter((k) => {
      const saved = load(k);
      if (!existsSync(this.file(k))) {
        missing.push(k);
        return true;
      }
      return JSON.stringify(this.load(k)) !== JSON.stringify(saved);
    });
    const linked = difference.filter((k) => k !== project);
    const requested = difference.filter((k) => k === project || includeLinked);
    if (preview) return { checkpoint: meta, difference, linked, missing };
    if (includeLinked === false && missing.some((k) => k !== project))
      throw Error("Cannot retain missing linked files. Choose includeLinked=true to recover them.");
    if (linked.length && includeLinked === undefined)
      throw Error(
        "Linked projects changed: " +
          linked.join(", ") +
          ". Set includeLinked=true to restore them too, or false to keep their live versions.",
      );
    const backup = this.commit(requested.map(load), false, project);
    return { checkpoint: meta, restored: requested, backup, retainedLinks: includeLinked ? [] : linked };
  }
}
