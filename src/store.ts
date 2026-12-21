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
import { rebuildLinks } from "./links.js";
import { id, projectSchema, validate, type Project } from "./model.js";

export function directory(root: string, child: string) {
  const path = join(root, child);
  if (!existsSync(path)) mkdirSync(path);
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error("Expected a local directory");
  return path;
}

function read(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 2_000_000) throw Error("Expected a local project file under 2 MB");
  return projectSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

export class Store {
  readonly root: string;
  // Only projects edited by this MCP session need a copy. History can be
  // exhausted, or consumed by undo, without losing the comparison baseline.
  private readonly originals = new Map<string, string>();
  constructor(path: string) {
    this.root = resolve(path);
    mkdirSync(this.root, { recursive: true });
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
  load = (key: string): Project => {
    const f = this.file(key);
    if (!existsSync(f)) throw Error("Project not found: " + key);
    const p = read(f);
    if (p.id !== key) throw Error("Inconsistent project id");
    return p;
  };
  sessionStart = (key: string): Project => {
    const saved = this.originals.get(key);
    return saved === undefined ? this.load(key) : JSON.parse(saved);
  };
  atSessionStart(p: Project) {
    const saved = this.originals.get(p.id);
    return saved === undefined || saved === JSON.stringify(p);
  }
  private remember(p: Project) {
    if (!this.originals.has(p.id)) this.originals.set(p.id, JSON.stringify(p));
  }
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
    const previous = read(f);
    if (previous.id !== key) throw Error("Invalid revision");
    return previous;
  }
  private persist(p: Project, create: boolean, undo = false) {
    const target = this.file(p.id);
    const content = JSON.stringify(p, null, 2) + "\n";
    if (Buffer.byteLength(content) > 2_000_000) throw Error("Maximum project size 2 MB");
    validate(projectSchema.parse(p), this.load);
    if (create) {
      if (existsSync(target)) throw Error("Project exists, use inspect or edit");
      writeFileSync(target, content, { flag: "wx" });
      return;
    }
    // A write never exposes a partially updated project. History survives restarts.
    if (!undo) {
      const prev = this.load(p.id);
      if (JSON.stringify(prev) === JSON.stringify(p)) return;
      this.remember(prev);
      const { dir, files } = this.history(p.id);
      const next = files.length ? Number(files.at(-1)!.slice(-15, -5)) + 1 : 1;
      writeFileSync(join(dir, String(next).padStart(10, "0") + ".json"), JSON.stringify(prev), {
        flag: "wx",
      });
      if (files.length >= 20) unlinkSync(files[0]);
    }
    const tmp = target + "." + randomUUID();
    writeFileSync(tmp, content, { flag: "wx" });
    renameSync(tmp, target);
  }
  create(p: Project) {
    this.persist(p, true);
    return p;
  }
  change(key: string, update: (p: Project) => void) {
    const p = this.load(key);
    update(p);
    rebuildLinks(p);
    this.persist(p, false);
    return p;
  }
  undo(key: string) {
    const f = this.history(key).files.at(-1);
    if (!f) throw Error("No earlier revision");
    const previous = read(f);
    if (previous.id !== key) throw Error("Invalid revision");
    this.remember(this.load(key));
    this.persist(previous, false, true);
    unlinkSync(f);
    return previous;
  }
}
