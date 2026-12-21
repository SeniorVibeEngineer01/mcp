import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { Store } from "./store.js";
import {
  animate,
  actor,
  cels,
  clip,
  coord,
  count,
  duration,
  id,
  index,
  layer,
  layerCels,
  name,
  newProject,
  palette,
  setLayers,
  size,
  tracks,
  type Project,
} from "./model.js";
import { editHelp, penHelp } from "./pixels.js";
import { analyze, pixels, Renderer } from "./render.js";
import { exportClip, preview } from "./export.js";

const store = new Store(process.argv[2] ?? "artwork");
const trace = process.argv[3] === "--trace";
const area = z
  .array(coord)
  .length(4)
  .pipe(z.tuple([coord, coord, size, size]))
  .describe("[x,y,width,height]");
const layers = z.array(layer).min(1).max(64);
const timing = {
  frames: count.optional(),
  ms: duration.optional().describe("Per frame, multiple of 10, default 100"),
  durations: z.array(duration).min(1).max(180).optional().describe("Per-frame ms instead of frames/ms"),
};
function times(input: { durations?: number[]; frames?: number; ms?: number }) {
  if (input.durations && (input.frames || input.ms)) throw Error("Use durations OR frames and ms");
  if (input.ms && !input.frames) throw Error("ms requires frames");
  return input.durations ?? (input.frames ? Array<number>(input.frames).fill(input.ms ?? 100) : undefined);
}

function summary(p: Project) {
  return {
    project: p.id,
    size: [p.width, p.height],
    layers: p.layers.map((l) => l.name),
    clips: Object.fromEntries(Object.entries(p.animations).map(([k, a]) => [k, a.durations.length])),
  };
}
type Response = { data: unknown; images?: Buffer[] };
const changed = (p: Project) => ({ data: summary(p) });
const selection = { animation: name.optional(), animations: z.array(name).min(1).max(4).optional() };
function selected(a: { animation?: string; animations?: string[] }) {
  if (a.animation && a.animations) throw Error("Set animation or animations");
  return a.animations ?? [a.animation ?? "base"];
}

function createServer() {
  const server = new McpServer({ name: "pixelart", version: "0.1.0" });
  function tool<S extends z.ZodRawShape>(
    key: string,
    description: string,
    schema: S,
    handler: (args: z.output<z.ZodObject<S>>) => Response,
    readOnly = false,
  ) {
    server.registerTool(
      key,
      {
        description,
        inputSchema: z.strictObject(schema),
        annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: false },
      },
      (args): CallToolResult => {
        const started = performance.now();
        let response: Response,
          error = false;
        try {
          response = handler(args as z.output<z.ZodObject<S>>);
        } catch (e) {
          error = true;
          response = { data: { error: (e as Error).message.slice(0, 1200) } };
        }
        const elapsedMs = Math.round((performance.now() - started) * 100) / 100;
        if (trace) {
          const { project, animation, animations, onion } = args as Record<string, unknown>;
          const audit = {
            tool: key,
            project,
            animation,
            animations,
            onion,
            elapsedMs,
            error,
            image: Boolean(response.images?.length),
            result: error || key === "export" ? response.data : undefined,
          };
          appendFileSync(join(store.root, "calls.jsonl"), JSON.stringify(audit) + "\n");
        }
        const content: CallToolResult["content"] = [{ type: "text", text: JSON.stringify(response.data) }];
        for (const image of response.images ?? [])
          content.push({ type: "image", mimeType: "image/png", data: image.toString("base64") });
        return { content, isError: error };
      },
    );
  }

  tool(
    "create_project",
    "Create a persistent sprite or scene, including the automatic base pose. Never animate base. Lowercase project ID, palette maps single letters/digits to RRGGBB. Supply all layers bottom to top in one call. " +
      penHelp,
    { project: id, width: size, height: size, palette, layers: layers.optional() },
    ({ project, ...props }) => changed(store.create(newProject({ id: project, ...props }))),
  );

  tool(
    "draw",
    "Draw many layers in one call. New layers stack on top. Existing layers append ops unless replace=true. pivot=[x,y]. " +
      penHelp,
    { project: id, layers, replace: z.boolean().optional(), palette: palette.optional() },
    (a) =>
      changed(
        store.change(a.project, (p) => {
          Object.assign(p.palette, a.palette);
          setLayers(p, a.layers, a.replace);
        }),
      ),
  );

  tool(
    "edit",
    "Patch named layers, recolor palette, change stacking or patch final frames. Only supplied layers/cels change. order must list every layer bottom to top. cels maps frame index to commands. " +
      penHelp +
      " " +
      editHelp,
    {
      project: id,
      layers: layers.optional(),
      replace: z.boolean().optional(),
      palette: palette.optional(),
      order: z.array(name).max(64).optional(),
      animation: name.optional(),
      cels: cels.optional(),
    },
    (a) =>
      changed(
        store.change(a.project, (p) => {
          if (!a.layers && !a.palette && !a.cels && !a.order) throw Error("Provide an edit");
          Object.assign(p.palette, a.palette);
          setLayers(p, a.layers ?? [], a.replace);
          if (a.order) {
            if (a.order.length !== p.layers.length || p.layers.some((l) => !a.order!.includes(l.name)))
              throw Error("Invalid layer order");
            p.layers.sort((x, y) => a.order!.indexOf(x.name) - a.order!.indexOf(y.name));
          }
          if (a.cels) {
            const anim = clip(p, a.animation ?? "base");
            for (const [k, v] of Object.entries(a.cels))
              anim.cels[k] = a.replace ? v : (anim.cels[k] ?? []).concat(v);
          }
        }),
      ),
  );

  tool(
    "animate",
    "Create/update one clip (base is automatic and reserved). Set frames+ms or durations on creation. Reuse base artwork: tracks maps layer names to repeating arrays of relative [dx,dy] or [dx,dy,clockwiseDegrees] about the pivot, or false to hide. For details patch only affected pixels: layerCels={cape:{'2':['line R 1 4 5 7']}} draws on one layer BEFORE its pose, preserving occlusion. cels maps frame numbers to final overlays. Frames start at 0. Only supplied tracks and cels change. replace resets the clip. " +
      penHelp +
      " " +
      editHelp,
    {
      project: id,
      animation: name,
      ...timing,
      tracks: tracks.optional(),
      cels: cels.optional(),
      layerCels: layerCels.optional(),
      replace: z.boolean().optional(),
    },
    (a) =>
      changed(
        store.change(a.project, (p) =>
          animate(
            p,
            a.animation,
            { durations: times(a), tracks: a.tracks, cels: a.cels, layerCels: a.layerCels },
            a.replace,
          ),
        ),
      ),
  );

  tool(
    "compose_scene",
    "Place existing animated sprite projects above this project's background layers. Actors loop at native timing. x,y = top left at frame 0, optional path = increasing [frame,x,y] absolute linear keyframes. flip mirrors horizontally. Use animate to animate background layers.",
    { project: id, animation: name, ...timing, actors: z.array(actor).min(1).max(16) },
    (a) =>
      changed(
        store.change(a.project, (p) => animate(p, a.animation, { durations: times(a), actors: a.actors })),
      ),
  );

  tool(
    "inspect",
    "List projects or inspect size, palette, pivots and clips. Use allLayers=true for ALL source commands in one call. Supply layer for a single source, animation for tracks, frame to limit to ONE pose and region for pixel rows.",
    {
      project: id.optional(),
      allLayers: z.boolean().optional(),
      animation: name.optional(),
      layer: name.optional(),
      frame: index.optional(),
      region: area.optional(),
    },
    (a) => {
      if (!a.project) return { data: { projects: store.list() } };
      const p = store.load(a.project);
      const selected = p.layers.find((l) => l.name === a.layer);
      if (a.layer && !selected) throw Error("Unknown layer " + a.layer);
      const { frame } = a;
      const timeline = a.animation || frame !== undefined ? clip(p, a.animation ?? "base") : undefined;
      if (frame !== undefined && timeline && frame >= timeline.durations.length)
        throw Error("Frame out of bounds");
      const raw =
        a.region && pixels(new Renderer(store.load).frame(p, a.animation, a.frame, a.layer), a.region);
      return {
        data: {
          ...summary(p),
          palette: p.palette,
          pivots: p.layers.map((l) => l.pivot ?? null),
          source: a.allLayers ? p.layers : selected,
          timeline:
            frame === undefined || !timeline
              ? timeline
              : {
                  frame,
                  ms: timeline.durations[frame],
                  poses: Object.fromEntries(
                    Object.entries(timeline.tracks).map(([k, t]) => [k, t[frame % t.length]]),
                  ),
                  cels: timeline.cels[frame],
                  layerCels: Object.fromEntries(
                    Object.entries(timeline.layerCels ?? {}).map(([k, v]) => [k, v[frame]]),
                  ),
                },
          pixels: raw,
        },
      };
    },
    true,
  );

  tool(
    "preview",
    "Return enlarged PNG contact sheets. Use animations for up to four clips in ONE call, or animation for one. Defaults to base or up to 16 evenly spaced frames. onion shows previous in pink, next in teal. Use layer or region to zoom in.",
    {
      project: id,
      ...selection,
      frames: z.array(index).min(1).max(16).optional(),
      scale: z.int().min(1).max(16).optional(),
      onion: z.boolean().optional(),
      layer: name.optional(),
      region: area.optional(),
    },
    (a) => {
      const p = store.load(a.project),
        renderer = new Renderer(store.load),
        images: Buffer[] = [];
      const data = selected(a).map((key) => {
        const n = clip(p, key).durations.length;
        const indices =
          a.frames ??
          Array.from({ length: Math.min(n, 16) }, (_, i) => (n <= 16 ? i : Math.round(((n - 1) * i) / 15)));
        const { image, ...layout } = preview(renderer, p, key, indices, a);
        images.push(image);
        return { animation: key, frames: indices, ...layout };
      });
      return { images, data: a.animations ? data : data[0] };
    },
    true,
  );

  tool(
    "analyze",
    "Report empty, clipped, consecutive duplicates and abrupt changes including the loop seam, accounting for sprite motion. Use animations to analyze up to four clips at once. Single-frame colors and warnings can be intentional.",
    { project: id, ...selection },
    (a) => {
      const p = store.load(a.project),
        renderer = new Renderer(store.load);
      const results = selected(a).map((key) => [key, analyze(renderer.all(p, key))] as const);
      return { data: a.animations ? Object.fromEntries(results) : results[0][1] };
    },
    true,
  );

  tool("undo", "Undo the last successful project edit, including across restarts.", { project: id }, (a) =>
    changed(store.undo(a.project)),
  );

  tool(
    "export",
    "Write a self-contained HTML player, animation.gif, transparent PNG frames and sheet.png + sheet.json per clip. Omit animations for all.",
    { project: id, animations: z.array(name).min(1).max(32).optional() },
    (a) => {
      const p = store.load(a.project);
      const keys = a.animations ?? Object.keys(p.animations);
      for (const key of keys) clip(p, key);
      return { data: keys.map((key) => exportClip(store, p, key)) };
    },
  );
  return server;
}
serveStdio(createServer);
