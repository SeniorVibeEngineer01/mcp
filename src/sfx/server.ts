import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { id } from "../model.js";
import { create, edit, inputs, edits, spec, type Project, isBed } from "./project.js";
import { prepare } from "./sync.js";
import { kinds, defaultDuration } from "./synth.js";
import { summary, publish } from "./export.js";

const root = resolve(process.argv[2] ?? "sounds"),
  art = resolve(process.argv[3] ?? "artwork");
mkdirSync(root, { recursive: true });
const trace = process.argv[4] === "--trace";
const file = (project: string) => join(root, id.parse(project) + ".json");
function load(project: string) {
  const path = file(project);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size > 2_000_000) throw Error("Expected a saved sound project: " + project);
  return spec.parse(JSON.parse(readFileSync(path, "utf8")));
}
function save(project: string, p: Project, update = false) {
  const path = file(project);
  if (!update && lstatSync(path, { throwIfNoEntry: false }))
    throw Error("Project exists. Edit it or choose a new ID.");
  const { timeline } = prepare(p, art);
  const bytes = JSON.stringify(p, null, 2) + "\n";
  if (Buffer.byteLength(bytes) > 2_000_000) throw Error("Project exceeds 2 MB");
  if (update) {
    const tmp = join(root, randomUUID() + ".tmp");
    writeFileSync(tmp, bytes, { flag: "wx" });
    try {
      renameSync(tmp, path);
    } catch (e) {
      unlinkSync(tmp);
      throw e;
    }
  } else writeFileSync(path, bytes, { flag: "wx" });
  return { path, ...summary(project, p, timeline) };
}

function createServer() {
  const server = new McpServer({ name: "sfx", version: "0.1.0" });
  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    schema: S,
    handler: (args: z.output<z.ZodObject<S>>) => Record<string, unknown>,
  ) {
    server.registerTool(
      name,
      {
        description,
        inputSchema: z.strictObject(schema),
        annotations: {
          readOnlyHint: name === "inspect",
          destructiveHint: name === "edit",
          openWorldHint: false,
        },
      },
      (args): CallToolResult => {
        const start = performance.now();
        let data: Record<string, unknown>,
          error = false;
        try {
          data = handler(args as z.output<z.ZodObject<S>>);
        } catch (e) {
          error = true;
          data = { error: (e as Error).message.slice(0, 1000) };
        }
        if (trace)
          appendFileSync(
            join(root, "calls.jsonl"),
            JSON.stringify({
              tool: name,
              project: (args as { project?: string }).project,
              elapsedMs: Math.round(performance.now() - start),
              error,
            }) + "\n",
          );
        return {
          content: [{ type: "text", text: JSON.stringify(data) }],
          structuredContent: data,
          isError: error,
        };
      },
    );
  }
  const project = id.describe("Lowercase sound project ID, separate from pixelart.");
  tool(
    "compose",
    "Create sound effects and stereo ambience offline. Choose kind for one sound or variants, durationMs with events for a timeline, preset=farminggame or devlog JSON, or clip={project,animation} for live pixelart sync. Clip automatically scores effects and grounded footsteps. Add events by frame or absolute atMs. Then review and export.",
    { project, ...inputs },
    ({ project, ...input }) => save(project, create(project, input)),
  );
  tool(
    "inspect",
    "List the sound library and saved projects, or inspect a resolved timeline, its automatic cue IDs and editable settings. Offset pages through 48 cues.",
    { project: project.optional(), offset: z.int().nonnegative().optional() },
    ({ project, offset }) => {
      if (!project)
        return {
          projects: readdirSync(root, { withFileTypes: true })
            .filter(
              (f) => f.isFile() && f.name.endsWith(".json") && id.safeParse(f.name.slice(0, -5)).success,
            )
            .map((f) => f.name.slice(0, -5))
            .sort(),
          library: kinds.map((kind) => ({ kind, bed: isBed(kind), durationMs: defaultDuration(kind) })),
        };
      const p = load(project);
      return {
        ...summary(project, p, prepare(p, art).timeline, offset),
        actionsDb: p.actionsDb,
        cueDb: p.cueDb,
        ambienceDb: p.ambienceDb,
        mute: p.mute,
        duck: p.duck,
      };
    },
  );
  tool(
    "edit",
    "Update selected settings and replace whole cues by ID, including automatic cues. Remove an override to restore its live source. saveAs keeps the original.",
    { project, saveAs: project.optional(), ...edits },
    ({ project, saveAs, ...patch }) => save(saveAs ?? project, edit(load(project), patch), !saveAs),
  );
  tool(
    "review",
    "Render WAV and an offline HTML player. Linked pixelart plays in sync. Check event times, levels and warnings before export.",
    { project },
    ({ project }) => {
      const p = load(project);
      return publish(root, project, p, prepare(p, art));
    },
  );
  tool(
    "export",
    "Render latest timeline to 48 kHz stereo WAV, synchronized offline player, project and sample positions. stems=true separates actions and ambience. individual=true adds dry reusable sounds for each cue (up to 64), with seamless ambience.",
    { project, stems: z.boolean().optional(), individual: z.boolean().optional() },
    ({ project, ...options }) => {
      const p = load(project);
      return publish(root, project, p, prepare(p, art), options);
    },
  );
  return server;
}
serveStdio(createServer);
