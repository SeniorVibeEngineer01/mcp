import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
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
import { z } from "zod";
import { projectName, create, request, settings, validate, change, parts, type Score } from "./project.js";
import { compose } from "./score.js";
import { printScore, summary } from "./export.js";

const root = resolve(process.argv[2] ?? "soundtracks");
mkdirSync(root, { recursive: true });
const trace = process.argv[3] === "--trace";
function file(id: string) {
  return join(root, projectName.parse(id) + ".json");
}
function load(id: string) {
  const src = file(id);
  const info = lstatSync(src, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size > 2000000)
    throw Error("Expected an existing local music project under 2 MB: " + id);
  return validate(JSON.parse(readFileSync(src, "utf8")));
}
function save(id: string, p: Score, update = false) {
  const path = file(id);
  const bytes = JSON.stringify(p, null, 2) + "\n";
  if (Buffer.byteLength(bytes) > 2000000) throw Error("Project exceeds 2 MB");
  const c = compose(p);
  if (!update) {
    if (lstatSync(path, { throwIfNoEntry: false }))
      throw Error("Project exists. Choose a new name or edit it.");
    writeFileSync(path, bytes, { flag: "wx" });
  } else {
    const temp = join(root, randomUUID() + ".tmp");
    writeFileSync(temp, bytes, { flag: "wx" });
    try {
      renameSync(temp, path);
    } catch (e) {
      unlinkSync(temp);
      throw e;
    }
  }
  return { project: id, path, ...summary(p, c) };
}

function createServer() {
  const server = new McpServer({ name: "music", version: "0.1.0" });
  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    schema: S,
    handler: (input: z.output<z.ZodObject<S>>) => Record<string, unknown>,
    readOnly = false,
  ) {
    server.registerTool(
      name,
      {
        description,
        inputSchema: z.strictObject(schema),
        annotations: { readOnlyHint: readOnly, destructiveHint: name === "edit", openWorldHint: false },
      },
      (args): CallToolResult => {
        const start = performance.now();
        let result: Record<string, unknown>,
          error = false;
        try {
          result = handler(args as z.output<z.ZodObject<S>>);
        } catch (e) {
          error = true;
          result = { error: (e as Error).message.slice(0, 800) };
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
          content: [{ type: "text", text: JSON.stringify(result) }],
          isError: error,
          structuredContent: result,
        };
      },
    );
  }
  const project = projectName.describe("Local project ID in lowercase.");
  tool(
    "compose",
    "Compose an original instrumental soundtrack. Choose one: preset=farminggame (14 s), devlog (inline FarmingGame Devlog Studio JSON), or durationMs for a custom clip. Set style, cuts, motif or narration in settings. Devlog timings include the editor's jump/swim trim. Then review or export.",
    { project, ...request.shape },
    ({ project, ...input }) => save(project, create(input)),
  );
  tool(
    "inspect",
    "List saved projects or inspect the current score. Supply part for editable notes with absolute timing.",
    { project: project.optional(), part: z.enum(parts).optional(), fromMs: z.int().min(0).optional() },
    ({ project, part, fromMs = 0 }) => {
      if (!project)
        return {
          projects: readdirSync(root, { withFileTypes: true })
            .filter(
              (s) =>
                s.isFile() && s.name.endsWith(".json") && projectName.safeParse(s.name.slice(0, -5)).success,
            )
            .map((s) => s.name.slice(0, -5))
            .sort(),
        };
      const p = load(project),
        c = compose(p);
      const notes = part
        ? c.notes
            .filter((n) => n.part === part && n.start >= fromMs * 48)
            .map((n) => ({
              atMs: Math.round(n.start / 48),
              lengthMs: Math.max(20, Math.round(n.length / 48)),
              voice: n.voice,
              midi: n.midi,
              velocity: Math.min(1, n.velocity),
              pan: n.pan,
            }))
        : undefined;
      return {
        project,
        ...summary(p, c),
        energy: p.energy,
        levels: p.levels,
        duck: p.duck,
        source: p.source,
        customParts: parts.filter((k) => p.overrides?.[k]),
        notes,
      };
    },
    true,
  );
  tool(
    "edit",
    "Change specified score settings only. Keep the original with saveAs. Replaces supplied lists, merges levels and individual part overrides. Null restores an automatically composed part. Review the changed version.",
    { project, saveAs: project.optional(), settings },
    ({ project, saveAs, settings }) =>
      save(saveAs ?? project, change(load(project), settings), saveAs === undefined),
  );
  tool(
    "review",
    "Render the saved arrangement to an offline HTML player and WAV. Check timing, exact cue samples, peaks, mono level and the loop seam. Report playback paths to the user.",
    { project },
    ({ project }) => printScore(root, project, load(project), "review"),
  );
  tool(
    "export",
    "Render a fresh, checked 48 kHz stereo WAV, MIDI, editable project, notes and offline HTML player. stems=true adds five aligned WAV files. Prior exports are unchanged.",
    { project, stems: z.boolean().optional() },
    ({ project, stems }) => printScore(root, project, load(project), "export", stems),
  );
  return server;
}
serveStdio(createServer);
