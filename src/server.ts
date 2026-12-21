import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { patchKeys, edits } from "./keyframes.js";
import { Store } from "./store.js";
import { compareClips } from "./compare.js";
import {
  animate,
  actor,
  cels,
  clip,
  coord,
  speed,
  id,
  index,
  layer,
  layerCels,
  orders,
  looks,
  layerOrder,
  heldValue,
  name,
  newProject,
  palette,
  point,
  setLayers,
  validate,
  size,
  tracks,
  type Project,
} from "./model.js";
import { editHelp, penHelp } from "./pixels.js";
import { pixels, Renderer } from "./render.js";
import { exportClip, preview } from "./export.js";
import { rig, targets, ground, bones, keys } from "./model.js";
import { inspectClip, Reviews, reviewFrames, detailFrames } from "./review.js";
import { joints } from "./limbs.js";
import { capture, compressTargets, insertPoses, transfer } from "./library.js";
import { mixOptions, mixClips } from "./mix.js";
import { rebuildLinks } from "./links.js";
import { gait, gaitOptions } from "./gait.js";
import { transition, transitionOptions } from "./transition.js";
import { budget, frameChoice, planTiming, previewFrames, times, timing } from "./timing.js";

const store = new Store(process.argv[2] ?? "artwork");
const trace = process.argv[3] === "--trace";
const area = z
  .array(coord)
  .length(4)
  .pipe(z.tuple([coord, coord, size, size]))
  .describe("[x,y,width,height]");
const layers = z.array(layer).min(1).max(64);

function summary(p: Project) {
  return {
    project: p.id,
    size: [p.width, p.height],
    layers: p.layers.map((l) => l.name),
    clips: Object.fromEntries(Object.entries(p.animations).map(([k, a]) => [k, a.durations.length])),
    limbs: p.rig && Object.keys(p.rig),
    boneNames: p.bones && Object.keys(p.bones),
    poses: p.poses && Object.keys(p.poses),
    linked: p.links && Object.keys(p.links),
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
  const reviews = new Reviews();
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
          const { project, animation, animations, onion, skeleton } = args as Record<string, unknown>;
          const audit = {
            tool: key,
            project,
            animation,
            animations,
            onion,
            skeleton,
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
    "Create a sprite or scene with automatic base pose. Never animate base. For people and creatures use one layer per limb, rig, then gait or animate with keys. Use transition for consecutive actions and mix_clips for simultaneous gestures. Lowercase project ID, palette maps single letters/digits to RRGGBB. Supply all layers bottom to top. " +
      penHelp,
    { project: id, width: size, height: size, palette, layers: layers.optional() },
    ({ project, ...props }) => changed(store.create(newProject({ id: project, ...props }))),
  );

  tool(
    "draw",
    "Draw many layers in one call. New layers stack on top. Existing layers append ops unless replace=true. pivot=[x,y]. Use onlyIn on a layer to show it only in listed clips (empty list resets). " +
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
      detach: z
        .boolean()
        .optional()
        .describe("With animation, unlink a generated clip while keeping its current frames."),
      animation: name.optional(),
      cels: cels.optional(),
    },
    (a) =>
      changed(
        store.change(a.project, (p) => {
          if (!a.layers && !a.palette && !a.cels && !a.order && !a.detach) throw Error("Provide an edit");
          if (a.detach) {
            if (!a.animation || !p.links?.[a.animation]) throw Error("Choose a linked animation to detach");
            delete p.links[a.animation];
          }
          if (a.cels && p.links?.[a.animation ?? "base"])
            throw Error("Detach the linked clip before painting its frames");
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
    "rig",
    "Define a bone tree and/or limbs. limbs keyed by existing whole-limb layers. parent is torso layer, root=[x,y] shoulder/hip on base art. upper/lower lengths in px. bend right puts knee right for a downward limb, left for elbow. width in px (3 or 5). colors is FOUR palette letters: outline, shade, main, light. tip is a centered / separated pixel grid for glove/boot. Use upperArt/lowerArt and named variants with animate looks for changing sleeves, hands or boots. held names a prop layer with grip pivot. Use onlyIn on the prop for clip-specific visibility. rest maps limbs to absolute [x,y] wrist/ankle base positions. Use animate with keys for hierarchy or targets for simple clips.",
    {
      project: id,
      limbs: rig
        .optional()
        .describe(
          "Optional swing [min,max] clockwise from down, flex [min,max] 0 straight to 180 folded. socket names a bone driving the limb root.",
        ),
      rest: z.record(name, point).optional(),
      bones: bones
        .optional()
        .describe(
          "Named FK bones with absolute bind pivot [x,y], optional parent bone, bound layers, local angle limit [min,max], lag in frames and drag degrees/px. Active for clips with keys. Supply whole changed definitions.",
        ),
    },
    (a) =>
      changed(
        store.change(a.project, (p) => {
          if (!a.limbs && !a.rest && !a.bones) throw Error("Supply bones, limbs or rest");
          if (a.limbs) p.rig = { ...p.rig, ...a.limbs };
          if (a.bones) p.bones = { ...p.bones, ...a.bones };
          if (a.rest) {
            const base = clip(p, "base");
            base.targets = {
              ...base.targets,
              ...Object.fromEntries(Object.entries(a.rest).map(([k, point]) => [k, [point]])),
            };
          }
        }),
      ),
  );
  tool(
    "plan_timing",
    "Plan a duration before authoring curves. Accounts for 10 ms ticks, 180 frames and canvas budget. Optional gait enforces even 6-60 frames. Use durationMs directly on animate, gait or compose_scene.",
    {
      project: id.optional(),
      width: size.optional(),
      height: size.optional(),
      ...budget,
      frames: z.int().positive().optional(),
      gait: z.boolean().optional(),
      advanceX: speed.optional(),
    },
    (a) => {
      if (a.project && (a.width || a.height)) throw Error("Choose project or width and height");
      if (!a.project && (!a.width || !a.height)) throw Error("Supply project or width and height");
      return {
        data: planTiming(a.project ? store.load(a.project) : { width: a.width!, height: a.height! }, a),
      };
    },
    true,
  );
  tool(
    "animate",
    "Create/update one clip (base reserved). Use transition to join existing clips with in-betweens. Use durationMs (+ optional fps), frames+ms or durations. Plan long clips with plan_timing. orders and looks key drawing order and limb variants per frame. tracks maps layers to repeating arrays of relative [dx,dy,optional clockwise degrees] about pivot or false to hide. Use rig then keys for bones and limbs. Simple clips may use targets. No tracks on driven layers. targets maps each limb to repeating ABSOLUTE [x,y,optional held angle] wrist/ankle points, replaces its base pixels with a bent two-bone limb. ground={y:sole row,advanceX:forward pixels/frame} checks stance slip. layerCels={cape:{'2':['line R 1 4 5 7']}} patches layer before pose or after drawing a limb. cels maps zero-based frames to final overlays. Only supplied tracks, targets and cels change. replace resets clip. " +
      penHelp +
      " " +
      editHelp,
    {
      project: id,
      animation: name,
      ...timing,
      tracks: tracks.optional(),
      poses: z
        .array(z.strictObject({ frame: index, pose: name }))
        .min(1)
        .max(180)
        .optional()
        .describe("Insert saved poses at these frames. Explicit keys override entire curves."),
      keys: keys
        .optional()
        .describe(
          "Activates bone hierarchy and rest limbs. Named sparse curves in ascending order: bones [frame,local dx,dy,deg], ik [frame,absolute x,y,held deg?], fk [frame,upper deg clockwise from down,positive bend deg,held deg?]. Choose one driver per limb. Replaces supplied curves. Locks per leg [{start,end,x}] inclusive, ankle x at start, tracks ground through frame zero. No tracks on bound layers.",
        ),
      targets: targets.optional(),
      ground: ground.optional(),
      cels: cels.optional(),
      layerCels: layerCels.optional(),
      orders: orders.optional(),
      looks: looks.optional(),
      replace: z.boolean().optional(),
    },
    (a) =>
      changed(
        store.change(a.project, (p) =>
          animate(
            p,
            a.animation,
            {
              durations: times(a, p),
              tracks: a.tracks,
              keys: a.poses ? insertPoses(p, a.animation, a.poses, a.keys, a.replace) : a.keys,
              cels: a.cels,
              layerCels: a.layerCels,
              orders: a.orders,
              looks: a.looks,
              targets: a.targets,
              ground: a.ground,
            },
            a.replace,
          ),
        ),
      ),
  );

  tool(
    "edit_keys",
    "Patch, insert or delete individual keys by frame. Use value without frame. Existing repeating targets/tracks are expanded. dryRun shows changed frames including interpolation and neighbors before saving. Use review after committing.",
    { project: id, animation: name, edits, dryRun: z.boolean().optional() },
    (a) => {
      const before = store.load(a.project);
      const change = (p: Project) => patchKeys(p, a.animation, a.edits);
      const after = a.dryRun ? structuredClone(before) : store.change(a.project, change);
      if (a.dryRun) {
        change(after);
        rebuildLinks(after);
        validate(after, store.load);
      }
      const comparison = compareClips(store.load, before, a.animation, after, a.animation);
      const n = comparison.frames;
      const frames = [
        ...new Set([
          ...a.edits.map((e) => e.frame),
          ...comparison.changes.map((c) => c.frame),
          ...a.edits.flatMap((e) => [(e.frame + n - 1) % n, (e.frame + 1) % n]),
        ]),
      ]
        .slice(0, 16)
        .sort((a, b) => a - b);
      return {
        data: { saved: !a.dryRun, comparison, frames, images: ["before", "after"] },
        images: [before, after].map(
          (p) => preview(new Renderer(store.load), p, a.animation, frames, {}).image,
        ),
      };
    },
  );
  tool(
    "gait",
    "Generate an editable keyed idle, walk, run, jump or four-legged trot for a rigged character. Bind the torso layer to a bone under root first. Includes automatic planted feet, weight shift and FK arm swing. Check preview and analyze. Tune individual curves with animate.",
    { project: id, animation: name, ...gaitOptions },
    ({ project, animation, ...options }) =>
      changed(store.change(project, (p) => gait(p, animation, options))),
  );
  tool(
    "save_pose",
    "Save bone and limb controls from a keyed frame or base to this project's pose library. Use animate poses to insert snapshots.",
    {
      project: id,
      pose: name,
      animation: name.optional(),
      frame: index.optional(),
      replace: z.boolean().optional(),
    },
    (a) =>
      changed(
        store.change(a.project, (p) => capture(p, a.animation ?? "base", a.frame ?? 0, a.pose, a.replace)),
      ),
  );
  tool(
    "compress",
    "Convert dense limb targets to cyclic linear keys. Returns proof for every rendered pixel, clipping count and frame duration. No need to inspect individual frames. Undo to restore targets.",
    { project: id, animation: name },
    (a) => {
      let counts;
      const p = store.change(a.project, (p) => {
        counts = compressTargets(p, a.animation);
      });
      return {
        data: {
          ...summary(p),
          counts,
          comparison: {
            identical: true,
            frames: clip(p, a.animation).durations.length,
            changedPixels: 0,
            timingChanges: 0,
          },
        },
      };
    },
  );
  tool(
    "compare",
    "Compare up to 32 clips, pixels, timings and clipping. To prove existing clips stayed unchanged use sessionStart=true (before this session's first edit, including linked scene sprites, survives undo). Default: last revision (revisionsBack=1..20). Or use referenceProject / referenceAnimation for live comparisons. History uses current scene sprites.",
    {
      project: id,
      ...selection,
      animations: z.array(name).min(1).max(32).optional(),
      revisionsBack: z.int().min(1).max(20).optional(),
      sessionStart: z.boolean().optional(),
      referenceProject: id.optional(),
      referenceAnimation: name.optional(),
    },
    (a) => {
      if ([a.revisionsBack, a.referenceProject, a.sessionStart].filter(Boolean).length > 1)
        throw Error("Choose sessionStart, history or a reference project");
      const current = store.load(a.project),
        keys = selected(a);
      if (a.referenceAnimation && keys.length !== 1)
        throw Error("Choose one animation with referenceAnimation");
      const ref = a.sessionStart
        ? store.sessionStart(a.project)
        : a.referenceProject
          ? store.load(a.referenceProject)
          : a.revisionsBack || !a.referenceAnimation
            ? store.previous(a.project, a.revisionsBack)
            : current;
      const results = keys.map(
        (k) =>
          [
            k,
            compareClips(
              store.load,
              ref,
              a.referenceAnimation ?? k,
              current,
              k,
              a.sessionStart ? store.sessionStart : store.load,
            ),
          ] as const,
      );
      return { data: a.animations ? Object.fromEntries(results) : results[0][1] };
    },
    true,
  );
  tool(
    "retarget",
    "Transfer a keyed animation onto a compatible rig in project. Optional source-to-destination boneMap/limbMap. Scales by proportions and re-plants contacts. Copies motion only. Review analyze and preview for reach, foot and clipping issues.",
    {
      project: id,
      animation: name,
      sourceProject: id,
      sourceAnimation: name,
      boneMap: z.record(name, name).optional(),
      limbMap: z.record(name, name).optional(),
      scale: z.number().min(0.01).max(100).optional(),
      ground: ground.optional(),
      replace: z.boolean().optional(),
    },
    (a) => changed(store.change(a.project, (p) => transfer(store.load(a.sourceProject), p, a))),
  );
  tool(
    "mix_clips",
    "Overlay selected arms or upper body bones on a walk without changing leg poses or timing. Same sprite project. Overlay fits the inclusive base start..end range. Optional fade, linked by default. Choose arms only if the torso drives legs.",
    { project: id, animation: name, ...mixOptions },
    ({ project, animation, ...options }) =>
      changed(store.change(project, (p) => mixClips(p, animation, options))),
  );
  tool(
    "transition",
    "Join two sprite clips from the same project in a new editable animation. Use linked=true to keep both source clips live, including through later edits. Automatically align moving foot phases and interpolate speed if both clips have ground and advanceX or stepsX. Repeat whole clips with fromRepeats/toRepeats. frames+ms or durationMs apply to each bridge (default 4 in-betweens). Includes a return bridge unless loop=false. Use bridgeOnly for just the endpoint poses and blend. Review before export.",
    { project: id, animation: name, ...transitionOptions },
    ({ project, animation, ...options }) => {
      let spans;
      const p = store.change(project, (p) => {
        spans = transition(p, animation, options);
      });
      return { data: { ...summary(p), transition: spans } };
    },
  );
  tool(
    "compose_scene",
    "Place sprite clips above the background. x,y = top left, path = increasing [frame,x,y] absolute linear keyframes. flip mirrors horizontally. Omit cycles for native timing or set cycles='fit' for seamless phase. Optional groundY and plantFeet pin stances in scene space. Check analyze.scene for slip and loop. Supports durationMs.",
    { project: id, animation: name, ...timing, actors: z.array(actor).min(1).max(16) },
    (a) =>
      changed(
        store.change(a.project, (p) => {
          animate(p, a.animation, { durations: times(a, p), actors: a.actors });
          const r = new Renderer(store.load);
          const scene = clip(p, a.animation);
          for (const actor of a.actors) if (actor.plantFeet) r.playback(scene, actor);
        }),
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
          rig: p.rig,
          bones: p.bones,
          library: p.poses,
          link: a.animation ? p.links?.[a.animation] : undefined,
          pivots: p.layers.map((l) => l.pivot ?? null),
          source: a.allLayers ? p.layers : selected,
          timeline:
            frame === undefined || !timeline
              ? timeline
              : {
                  frame,
                  ms: timeline.durations[frame],
                  order: layerOrder(p, timeline, frame).map((i) => p.layers[i].name),
                  looks: Object.fromEntries(
                    Object.entries(timeline.looks ?? {}).map(([k, v]) => [
                      k,
                      heldValue(v, frame) ?? "default",
                    ]),
                  ),
                  joints:
                    (timeline.targets || timeline.keys) &&
                    Object.fromEntries(joints(p, a.animation ?? "base", frame).limbs),
                  bones: timeline.keys && Object.fromEntries(joints(p, a.animation ?? "base", frame).bones),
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
    "PNG contact sheets. Long clips prioritize diagnostic frames unless frames are specified. Use animations for up to four clips in ONE call, or animation for one. Up to 16 frames. skeleton overlays rig (violet bones, white roots, pink joints, green ends, yellow locked feet, red unreachable or limited), onion shows neighboring silhouettes. Use layer or region to zoom in.",
    {
      project: id,
      ...selection,
      frames: z
        .array(frameChoice)
        .min(1)
        .max(16)
        .optional()
        .describe(
          "Indices or first/middle/last per clip. For mixed lengths extra indices are reported as skipped.",
        ),
      scale: z.int().min(1).max(16).optional(),
      onion: z.boolean().optional(),
      view: z
        .enum(["gray", "silhouette"])
        .optional()
        .describe("Inspect scene contrast or visible actor silhouettes. Use scale=1 for native size."),
      skeleton: z.boolean().optional(),
      layer: name.optional(),
      region: area.optional(),
    },
    (a) => {
      const p = store.load(a.project),
        renderer = new Renderer(store.load),
        images: Buffer[] = [];
      const checked: ReturnType<typeof inspectClip>[] = [];
      const data = selected(a).map((key) => {
        if (a.view && (a.layer || a.skeleton || a.onion))
          throw Error("Choose view separately from layer, skeleton or onion");
        const n = clip(p, key).durations.length;
        const smart = n > 16 && !a.frames ? inspectClip(renderer, p, key) : undefined;
        const selection = smart
          ? reviewFrames(smart.data!, clip(p, key).cuts)
          : previewFrames(key, n, a.frames, (a.animations?.length ?? 0) > 1);
        const { image, ...layout } = preview(renderer, p, key, selection.frames, a);
        if (
          !a.view &&
          !a.layer &&
          !a.region &&
          !a.onion &&
          selection.frames.includes(0) &&
          selection.frames.includes(n - 1)
        )
          checked.push(smart ?? inspectClip(renderer, p, key, false));
        images.push(image);
        return { animation: key, ...selection, ...layout };
      });
      for (const check of checked) reviews.record(check, a.skeleton ? "skeleton" : "preview");
      return { images, data: a.animations ? data : data[0] };
    },
    true,
  );

  tool(
    "analyze",
    "Use checks.* for actual coverage (unknown is not a pass). jitter flags short segment reversals, readability shows occlusion and weak scene edges including focus layers. Check scene actors for foot slips, missed locks and changes on loop reset. Report empty, clipped, duplicates, jumps, single-frame colors. Check unreachable, detached, grip, contacts, below, slip, airborne, limited (limb angles), boneLimits and lockMiss. Review abrupt (>90 degree segment turn since previous frame, including loop), folded (tip within 20% of reach from root) and occluded (<25% of glove or shoe visible; overlap may be intended). motion.suggestions are optional fixes for reach and sudden turns. Use edit_keys for local corrections, then review. Up to four clips.",
    { project: id, ...selection },
    (a) => {
      const p = store.load(a.project),
        renderer = new Renderer(store.load);
      const results = selected(a).map((key) => [key, inspectClip(renderer, p, key)] as const);
      for (const [, item] of results) reviews.record(item, "analysis");
      return {
        data: a.animations
          ? Object.fromEntries(results.map(([k, item]) => [k, item.data]))
          : results[0][1].data,
      };
    },
    true,
  );

  tool(
    "review",
    "Final check before export. Prioritizes warnings, contact changes and cuts. Returns analysis, normal contact sheet and, when available, a skeleton sheet per clip including scene actors. Look at images and loop, fix issues, repeat review after edits. Up to four clips.",
    { project: id, ...selection, scale: z.int().min(1).max(16).optional() },
    (a) => {
      const p = store.load(a.project),
        r = new Renderer(store.load),
        images: Buffer[] = [];
      const checked = selected(a).map((key) => {
        const inspection = inspectClip(r, p, key);
        const { frames, focus } = reviewFrames(inspection.data!, clip(p, key).cuts);
        const sheets = inspection.signatures.skeleton ? [false, true] : [false];
        for (const skeleton of sheets)
          images.push(preview(r, p, key, frames, { scale: a.scale, skeleton }).image);
        const views = inspection.data!.scene ? (["gray", "silhouette"] as const) : [];
        for (const view of views) images.push(preview(r, p, key, frames, { view, scale: 1 }).image);
        const details = detailFrames(p, key, focus);
        for (const d of details)
          images.push(preview(r, p, key, d.frames, { region: d.region, scale: 7 }).image);
        return {
          key,
          inspection,
          result: {
            animation: key,
            ...inspection.data,
            previewFrames: frames,
            focus,
            details,
            images: [
              ...sheets.map((s) => (s ? "skeleton" : "normal")),
              ...views,
              ...details.map((d) => d.reason),
            ],
          },
        };
      });
      for (const { inspection } of checked) reviews.record(inspection);
      return {
        data: a.animations ? Object.fromEntries(checked.map((c) => [c.key, c.result])) : checked[0].result,
        images,
      };
    },
    true,
  );

  tool(
    "undo",
    "Undo the last successful project edit, including across restarts. Stop at atSessionStart=true to preserve earlier work. Verify preserved clips with compare sessionStart=true.",
    { project: id },
    (a) => {
      const p = store.undo(a.project);
      return { data: { ...summary(p), atSessionStart: store.atSessionStart(p) } };
    },
  );

  tool(
    "export",
    "Run review first on the final version in this session. Exports HTML player, GIF, PNG frames and sheet.png + sheet.json per clip. Omit animations for all including base. Set requireReview=false only for explicitly unchecked drafts.",
    {
      project: id,
      animations: z.array(name).min(1).max(32).optional(),
      requireReview: z.boolean().optional(),
    },
    (a) => {
      const p = store.load(a.project);
      const keys = a.animations ?? Object.keys(p.animations);
      // Cache the same dependency snapshots for preflight and rendering.
      const r = new Renderer(store.load);
      const checks = keys.map((key) => ({ key, missing: reviews.missing(inspectClip(r, p, key)) }));
      const pending = checks.filter((c) => c.missing.length);
      if (a.requireReview !== false && pending.length)
        throw Error(
          "Run review on the final clips (up to 4 at once), then export again. Missing or stale: " +
            pending.map((c) => c.key + " (" + c.missing.join(", ") + ")").join("; "),
        );
      return {
        data: checks.map(({ key, missing }) => ({
          ...exportClip(store, p, key, r),
          reviewed: !missing.length,
          ...(missing.length ? { missing } : {}),
        })),
      };
    },
  );
  return server;
}
serveStdio(createServer);
