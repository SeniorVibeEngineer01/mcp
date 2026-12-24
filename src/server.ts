import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { posePlanOptions, posePlan, poseSheet } from "./poseplan.js";
import { trailOptions, motionTrails } from "./trails.js";
import { subpixel } from "./subpixel.js";
import { effects, effectWindow } from "./vfx.js";
import { drawingOptions, editDrawings } from "./drawings.js";
import { actionOptions, applyAction } from "./action.js";
import { springOptions, bakeSpring } from "./spring.js";
import { balanceArms, balanceOptions } from "./arms.js";
import { motionTool, optimizeOptions } from "./optimize-tool.js";
import { detailOptions, checkDetails } from "./details.js";
import { sheetOptions, useSheet } from "./sheets.js";
import { lightingOptions, setLighting } from "./lighting.js";
import { Store } from "./store.js";
import { checkpointId } from "./checkpoints.js";
import { compareClips } from "./compare.js";
import {
  animate,
  articulation,
  actor,
  cels,
  clip,
  coord,
  speed,
  id,
  index,
  layer,
  layerCels,
  name,
  newProject,
  palette,
  point,
  poseMark,
  setLayers,
  size,
  tracks,
  type Project,
} from "./model.js";
import { editHelp, penHelp } from "./pixels.js";
import { pixels, Renderer } from "./render.js";
import { exportClip, preview } from "./export.js";
import { rig, targets, ground, bones, keys, volumes } from "./model.js";
import { inspectClip, reviewFrames, Reviews } from "./review.js";
import { joints } from "./limbs.js";
import { contacts } from "./collision.js";
import { capture, compressTargets, insertPoses, insertArticulation, transfer } from "./library.js";
import { gait, gaitOptions } from "./gait.js";
import { transition, transitionOptions } from "./transition.js";
import { budget, frameChoice, planTiming, previewFrames, times, timing } from "./timing.js";
import { camera, cameraFrame } from "./camera.js";
import { physicsFrame } from "./scene.js";
import { batchOptions, inspectBatch } from "./batch.js";

const store = new Store(process.argv[2] ?? "artwork");
const trace = process.argv[3] === "--trace";
const area = z
  .array(coord)
  .length(4)
  .pipe(z.tuple([coord, coord, size, size]))
  .describe("[x,y,width,height]");
const layers = z.array(layer).min(1).max(64);
const sceneCamera = camera
  .nullable()
  .optional()
  .describe(
    "Animated camera. keys=[{frame,x,y,zoom?}]. Parallax by layer or actor, tile layers for continuous pans. Use null to reset.",
  );

function summary(p: Project) {
  return {
    project: p.id,
    protected: store.archive.protected(p.id),
    sessionStart: store.archive.start(p.id),
    size: [p.width, p.height],
    layers: p.layers.map((l) => l.name),
    clips: Object.fromEntries(Object.entries(p.animations).map(([k, a]) => [k, a.durations.length])),
    limbs: p.rig && Object.keys(p.rig),
    boneNames: p.bones && Object.keys(p.bones),
    poses: p.poses && Object.keys(p.poses),
    drawings: p.drawings && Object.keys(p.drawings),
    placements: p.placements?.length,
    modelSheets: p.sheets && Object.keys(p.sheets),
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
          const { project, animation, animations, onion, skeleton, depth } = args as Record<string, unknown>;
          const audit = {
            tool: key,
            project,
            animation,
            animations,
            onion,
            skeleton,
            depth,
            elapsedMs,
            ...(key === "optimize_motion" &&
            response.data &&
            typeof response.data === "object" &&
            "backend" in response.data
              ? { backend: response.data.backend }
              : {}),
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
    "Create a sprite or scene with automatic base pose. Never animate base. For people and creatures use one layer per limb, rig, then gait or animate with keys. Join clips using transition. On rotating layers rotation=stable optionally preserves pixel details. Lowercase project ID, palette maps single letters/digits to RRGGBB. Supply all layers bottom to top. " +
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
    "drawings",
    "Reuse original pixel drawings across frames, layers and projects. define={eye:{width:3,height:1,ops:['grid 0 0 AAA']}}. place=[{id:'blink',layer:'head',drawing:'eye',at:[3,4]}]. Placements stay linked, before per-layer cels and motion. Supply a sequence for animation. Each drawing can use its own palette page. detach copies the current pixels' source for named placements. Inspect allLayers for definitions.",
    { project: id, ...drawingOptions.shape },
    ({ project, ...input }) => {
      let data;
      store.change(project, (p) => {
        data = editDrawings(p, input, store.load);
      });
      return { data };
    },
  );
  tool(
    "model_sheet",
    "Compare and save 2 to 12 directions of a character. Draw each view in a named clip or another sprite first. One row per view, columns at common time phases. Use flip for mirrored directions, anchors for ground alignment, guides for proportions. Omit views to revisit. exportSheet writes clean PNG and JSON.",
    { project: id, ...sheetOptions.shape },
    ({ project, ...input }) => useSheet(store, project, input),
  );
  tool(
    "rig",
    "Define bones and/or limbs keyed by existing whole-limb layers. parent is torso layer, root=[x,y] shoulder/hip. upper/lower lengths in px. bend is the joint side for a DOWNWARD limb. Facing right usually use left elbows, right knees. Reverse facing left. Compare IK alternatives with balance_arms. width in px (3 or 5). colors is FOUR palette letters: outline, shade, main, light. tip is a centered / separated glove/boot grid. held names a prop with grip pivot. onlyIn limits prop visibility. rest maps limbs to absolute [x,y] wrist/ankle positions. Optional softness for free IK, correctives for pose-dependent drawings. Use animate with keys for hierarchy or targets for simple clips.",
    {
      project: id,
      limbs: rig
        .optional()
        .describe(
          "Optional swing [min,max] clockwise from down, flex [min,max] 0 straight to 180 folded. socket names a bone driving the limb root. For 2.5D use z=[root,joint,end] in pixels and depthLimits for out-of-plane tilt and spatial flex.",
        ),
      rest: z.record(name, point).optional(),
      volumes: volumes.optional(),
      bones: bones
        .optional()
        .describe(
          "Named FK bones with absolute bind pivot [x,y], optional parent bone, bound layers, local angle limit [min,max], lag in frames and drag degrees/px. Active for clips with keys. Supply whole changed definitions.",
        ),
    },
    (a) =>
      changed(
        store.change(a.project, (p) => {
          if (!a.limbs && !a.rest && !a.bones && !a.volumes)
            throw Error("Supply bones, limbs, volumes or rest");
          if (a.volumes) p.volumes = a.volumes;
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
    "Create/update one clip (base reserved). Use pose_plan for silhouettes and breakdowns or transition for successive actions. Optional keys.curves sets per-channel timing and spatial Bezier paths. subpixel changes shading without moving a layer. Use durationMs (+ optional fps), frames+ms or durations. Plan long clips with plan_timing. tracks maps layers to repeating arrays of relative [dx,dy,optional clockwise degrees] about pivot or false to hide. Use rig then keys for bones and limbs. Simple clips may use targets. No tracks on driven layers. targets maps each limb to repeating ABSOLUTE [x,y,optional held angle] wrist/ankle points, replaces its base pixels with a bent two-bone limb. ground={y:sole row,advanceX:forward pixels/frame} checks stance slip. layerCels={cape:{'2':['line R 1 4 5 7']}} patches layer before pose or after drawing a limb. cels maps zero-based frames to final overlays. Only supplied tracks, targets and cels change. replace resets clip. " +
      penHelp +
      " " +
      editHelp,
    {
      project: id,
      animation: name,
      ...timing,
      camera: sceneCamera,
      tracks: tracks.optional(),
      poses: z
        .array(poseMark)
        .min(1)
        .max(180)
        .optional()
        .describe("Insert saved poses at these frames. Explicit keys override entire curves."),
      keys: keys
        .optional()
        .describe(
          "Activates bone hierarchy and rest limbs. Ascending frame keys. bones [frame,local dx,dy,deg], turn [frame,yaw,pitch?] rotates shoulders or hips. Choose one driver per limb: ik [frame,absolute x,y,held deg?], fk [frame,upper deg clockwise from down,bend deg,held deg?], or ik3 [frame,absolute x,y,z,held deg?] for automatic spatial bends around rig volumes. +Z toward camera. For planar ik/fk only: depth [frame,rootZ,elbowZ,wristZ] relative to socket. boneZ [frame,z]. Replaces supplied curves. Locks per leg [{start,end,x}] inclusive, flat footprint x at start, tracks ground through frame zero. No tracks on bound layers.",
        ),
      targets: targets.optional(),
      ground: ground.optional(),
      cels: cels.optional(),
      layerCels: layerCels.optional(),
      subpixel: subpixel.optional(),
      articulation: articulation.optional(),
      replace: z.boolean().optional(),
    },
    (a) =>
      changed(
        store.change(a.project, (p) => {
          const durations = times(a, p);
          animate(
            p,
            a.animation,
            {
              durations,
              camera: a.camera ?? undefined,
              tracks: a.tracks,
              subpixel: a.subpixel,
              articulation: a.poses
                ? insertArticulation(p, a.animation, a.poses, a.articulation, a.replace)
                : a.articulation,
              keys: a.poses ? insertPoses(p, a.animation, a.poses, a.keys, a.replace, durations) : a.keys,
              cels: a.cels,
              layerCels: a.layerCels,
              targets: a.targets,
              ground: a.ground,
            },
            a.replace,
          );
          if (a.camera === null) delete clip(p, a.animation).camera;
        }),
      ),
  );

  tool(
    "action",
    "Time anticipation, contact, follow-through and recovery on an existing clip (4+ frames). Add anchored squash/stretch, a smear and an optional sfx contact cue. Replaces prior action. Review again. clear keeps the resulting durations.",
    { project: id, animation: name, ...actionOptions.shape },
    ({ project, animation, ...input }) => {
      let data;
      store.change(project, (p) => {
        data = applyAction(p, animation, input);
      });
      return { data };
    },
  );
  tool(
    "optimize_motion",
    "Polish a character's motion in one call. Search neighboring IK, IK3, FK or target poses for smoother paths, fewer collisions and jumps. For knee pops, compare local Soft IK and ankle curve edits. Protect timing, main poses, foot contacts and grips. Compare up to three suggestions with original, skeletons, joint trails and pixel differences. Save a preview with apply=<id>, then review. history and restore access permanent checkpoints.",
    optimizeOptions,
    motionTool(store),
  );
  tool(
    "balance_arms",
    "Compare whole-clip IK elbow directions together on rendered frames. Check raised elbows, face coverage, hands, grip, joint limits and abrupt turns. Returns original and recommended sheets with skeletons. Preview by default. apply=true writes only this clip's articulation keys. Run review afterwards.",
    { project: id, animation: name, ...balanceOptions.shape },
    ({ project, animation, ...options }) => {
      const p = store.load(project),
        r = new Renderer(store.load);
      const { best, data, focus } = balanceArms(r, p, animation, options);
      const frames = reviewFrames(animation, clip(p, animation), focus);
      const images = (best === p ? [p] : [p, best]).flatMap((q) =>
        [false, true].map((skeleton) => preview(r, q, animation, frames, { skeleton }).image),
      );
      const saved = !!options.apply && best !== p;
      if (saved)
        store.change(project, (current) => {
          if (JSON.stringify(current) !== JSON.stringify(p))
            throw Error("Project changed during comparison. Try again.");
          current.animations[animation] = best.animations[animation];
        });
      return {
        data: {
          ...data,
          saved,
          frames,
          sheets:
            best === p
              ? ["original", "skeleton"]
              : ["original", "skeleton", "recommended", "recommended skeleton"],
        },
        images,
      };
    },
  );
  tool(
    "secondary_motion",
    "Damped spring follow-through for hair, scarf or tail on an existing keyed clip. Use a parent-to-tip bone chain. previewOnly shows the result without saving. Otherwise bakes editable bone keys. Undo before retrying or give explicit rest angles.",
    { project: id, animation: name, previewOnly: z.boolean().optional(), ...springOptions.shape },
    ({ project, animation, previewOnly, ...options }) => {
      let result;
      const apply = (p: Project) => {
        result = bakeSpring(p, animation, options);
      };
      const p = previewOnly ? store.load(project) : store.change(project, apply);
      if (previewOnly) apply(p);
      const indices = reviewFrames(animation, clip(p, animation));
      const r = new Renderer(store.load);
      return {
        data: { saved: !previewOnly, simulation: result, frames: indices },
        images: [
          preview(r, p, animation, indices, {}).image,
          preview(r, p, animation, indices, { skeleton: true }).image,
        ],
      };
    },
  );
  tool(
    "lighting",
    "Define material color ramps on a sprite. Add local or world lights on a clip or scene, moving with an effect or at [x,y]. A scene lights actors using their own materials, including mirrored sprites. Mask by layer or by material. No new colors are generated.",
    { project: id, ...lightingOptions.shape },
    ({ project, ...input }) => {
      let data;
      store.change(project, (p) => {
        data = setLighting(p, input);
      });
      return { data };
    },
  );
  tool(
    "effects",
    "Add palette-based animated VFX to an existing sprite clip or scene. Send full effect definitions. Matching ids are updated in place, new effects stack above earlier ones. remove deletes by id, replace=true resets the list. start/end are inclusive frame indices. Use short windows for impact, splash, ripple, dust and magic. Other effects loop. plane=middle places effects above the background and behind actors. Use sfx.compose with clip to hear matching sounds. Review again after changes.",
    {
      project: id,
      animation: name,
      effects: effects.optional(),
      remove: z.array(name).min(1).max(24).optional(),
      replace: z.boolean().optional(),
    },
    ({ project, animation, effects: incoming = [], remove = [], replace }) => {
      if (!replace && !remove.length && !incoming.length) throw Error("Supply effects, remove or replace");
      const p = store.change(project, (p) => {
        const a = clip(p, animation);
        const map = new Map((replace ? [] : (a.effects ?? [])).map((e) => [e.id, e]));
        for (const key of remove) if (!map.delete(key)) throw Error("Unknown effect " + key);
        if (new Set(incoming.map((e) => e.id)).size !== incoming.length) throw Error("Duplicate effect id");
        for (const item of incoming) map.set(item.id, item);
        if (map.size) a.effects = [...map.values()];
        else delete a.effects;
      });
      const a = clip(p, animation);
      return {
        data: {
          ...summary(p),
          animation,
          effects: a.effects?.map((e) => ({ ...e, ...effectWindow(e, a.durations) })) ?? [],
        },
      };
    },
  );
  tool(
    "pose_plan",
    "Pose-to-pose sprite animation with a silhouette sheet. Save distinct poses with save_pose, block 4 to 6 main poses, add breakdowns, then tween. Use animate with layerCels for pixel touchups. Preview the stored plan anytime. Run review before export.",
    { project: id, animation: name, ...posePlanOptions },
    ({ project, animation, ...options }) => {
      const p = store.change(project, (p) => posePlan(p, animation, options));
      return poseSheet(new Renderer(store.load), p, animation);
    },
  );
  tool(
    "motion_trails",
    "Plot the entire motion of hands, elbows, feet or bones in a sprite or a scene, relative to the canvas, torso or parent joint. Read the paths alongside preview. This is diagnostic only.",
    { project: id, animation: name, ...trailOptions },
    ({ project, animation, ...options }) =>
      motionTrails(new Renderer(store.load), store.load(project), animation, options),
    true,
  );
  tool(
    "gait",
    "Generate an editable keyed idle, walk, run, jump or four-legged trot for a rigged character. Bind the torso layer to a bone under root first. Includes automatic planted feet, weight shift and FK arm swing. Optional footRoll adds heel, ball and toe pivots for walk/run. Check preview, motion_trails and analyze. Tune individual curves with animate.",
    { project: id, animation: name, ...gaitOptions },
    ({ project, animation, ...options }) =>
      changed(store.change(project, (p) => gait(p, animation, options))),
  );
  tool(
    "save_pose",
    "Save one pose with pose and frame, or an entire set from the same clip in one call with poses=[{pose,frame},...]. Takes snapshots of bone and limb controls. Use pose_plan for staged silhouettes and tweening, or animate poses to insert snapshots.",
    {
      project: id,
      pose: name.optional(),
      poses: z.array(poseMark).min(1).max(128).optional(),
      animation: name.optional(),
      frame: index.optional(),
      replace: z.boolean().optional(),
    },
    (a) =>
      changed(
        store.change(a.project, (p) => {
          if (a.poses && (a.pose || a.frame !== undefined))
            throw Error("Use poses or a single pose and frame");
          const batch = a.poses ?? (a.pose && [{ pose: a.pose, frame: a.frame ?? 0 }]);
          if (!batch) throw Error("Supply pose or poses");
          if (new Set(batch.map((s) => s.pose)).size !== batch.length) throw Error("Use distinct pose names");
          for (const { pose, frame } of batch) capture(p, a.animation ?? "base", frame, pose, a.replace);
        }),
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
    "checkpoint",
    "Save, list, preview or restore complete project states across sessions, including rigs, drawings, animations and linked sources. The first edit saves 'start'. Use preview to see which projects would change. Restore keeps existing protections, creates a safety copy and requires includeLinked when linked projects changed. Use compare with checkpoint for pixel differences.",
    {
      project: id,
      action: z.enum(["save", "list", "preview", "restore"]),
      label: z.string().trim().min(1).max(120).optional(),
      checkpoint: checkpointId.optional(),
      includeLinked: z.boolean().optional(),
    },
    ({ project, action, label, checkpoint, includeLinked }) => {
      if (label !== undefined && action !== "save") throw Error("label is for save only");
      if (includeLinked !== undefined && action !== "restore")
        throw Error("includeLinked is for restore only");
      if (action === "preview" || action === "restore") {
        if (!checkpoint) throw Error("Supply a checkpoint id or start");
        return { data: store.restore(project, checkpoint, includeLinked, action === "preview") };
      }
      if (checkpoint) throw Error("Choose preview or restore to use a checkpoint");
      if (action === "list")
        return {
          data: {
            project,
            sessionStart: store.archive.start(project),
            checkpoints: store.archive.list(project),
          },
        };
      return { data: store.archive.save(project, "manual", label) };
    },
  );

  tool(
    "protection",
    "Reviewed exports are automatically protected across sessions, including linked scene pixels, timing and skeletons. Use status to see locks or lock after review. Only unlock named clips for intentional revisions to those clips. Unlock saves a backup. Never unlock earlier clips to work around an unrelated edit or undo.",
    {
      project: id,
      action: z.enum(["status", "lock", "unlock"]),
      animations: z.array(name).min(1).max(32).optional(),
    },
    ({ project, action, animations }) => {
      const p = store.load(project);
      if (action === "status") return { data: { project, protected: store.archive.protected(project) } };
      if (!animations) throw Error("Explicitly name the animations to " + action);
      if (action === "unlock") return { data: store.archive.unlock(project, animations) };
      const r = new Renderer(store.load);
      const selected = animations.map((key) => {
        const inspection = inspectClip(r, p, key);
        if (reviews.missing(inspection).length) throw Error("Run review before locking " + key);
        return [key, inspection.integrity] as const;
      });
      return { data: { protected: store.archive.lock(project, Object.fromEntries(selected), "lock") } };
    },
  );

  tool(
    "compare",
    "Compare up to 32 clips pixel by pixel including timings and clipping. Use checkpoint='start' for all changes since the first edit of this session or a checkpoint id for frozen linked sources. Default compares only the previous saved revision (revisionsBack=1..20) with live sources. Or set referenceProject / referenceAnimation for a live comparison. Missing frames count as full-frame changes.",
    {
      project: id,
      ...selection,
      animations: z.array(name).min(1).max(32).optional(),
      revisionsBack: z.int().min(1).max(20).optional(),
      checkpoint: checkpointId.optional(),
      referenceProject: id.optional(),
      referenceAnimation: name.optional(),
    },
    (a) => {
      if ([a.revisionsBack, a.referenceProject, a.checkpoint].filter(Boolean).length > 1)
        throw Error("Choose revision, checkpoint or reference project");
      const current = store.load(a.project),
        keys = selected(a);
      if (a.referenceAnimation && keys.length !== 1)
        throw Error("Choose one animation with referenceAnimation");
      const saved = a.checkpoint ? store.archive.open(a.project, a.checkpoint) : undefined;
      const ref = saved
        ? saved.load(a.project)
        : a.referenceProject
          ? store.load(a.referenceProject)
          : a.revisionsBack || !a.referenceAnimation
            ? store.previous(a.project, a.revisionsBack)
            : current;
      const results = keys.map(
        (k) =>
          [k, compareClips(store.load, ref, a.referenceAnimation ?? k, current, k, saved?.load)] as const,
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
    "transition",
    "Join two sprite clips from the same project in a new editable animation. Blends tracks, bone angles, limbs and steps, not pixels. frames+ms or durationMs apply to each bridge (default 4 in-betweens). Includes a return bridge unless loop=false. Use bridgeOnly for just the endpoint poses and blend. Review before export.",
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
    "Place sprite clips above the background. x,y = top left, path = increasing [frame,x,y] absolute linear keyframes. flip mirrors horizontally. Omit cycles for native timing or set cycles='fit' for seamless phase. Optional groundY and plantFeet pin stances. camera pans and zooms with parallax. Only actors with body collide. Use dynamic bodies with velocity, mass, gravity or impulses, static obstacles or kinematic path pushers. Check analyze.scene for contacts, slip and loop. Supports durationMs.",
    { project: id, animation: name, ...timing, actors: z.array(actor).min(1).max(16), camera: sceneCamera },
    (a) =>
      changed(
        store.change(a.project, (p) => {
          animate(p, a.animation, {
            durations: times(a, p),
            actors: a.actors,
            camera: a.camera ?? undefined,
          });
          const r = new Renderer(store.load);
          const scene = clip(p, a.animation);
          if (a.camera === null) delete scene.camera;
          for (const actor of a.actors) if (actor.plantFeet) r.playback(scene, actor);
        }),
      ),
  );

  tool(
    "inspect_batch",
    "Measure all frames in one call instead of repeating inspect. colors (RRGGBB, #RRGGBB or palette keys) give exact pixel counts, centers and boxes per region. Also tracks details, actor placements and joint visibility in screen space. Optional start/end/step, summaryOnly for compact reports.",
    { project: id, animation: name.optional(), ...batchOptions },
    ({ project, animation, ...options }) => ({
      data: inspectBatch(new Renderer(store.load), store.load(project), animation ?? "base", options),
    }),
    true,
  );

  tool(
    "inspect",
    "List projects or inspect size, palette, pivots and clips. Use allLayers=true for all source commands. Supply layer for a single source, animation for tracks, frame for ONE pose including camera, physics and joints, region for up to 4096 pixels. Use inspect_batch for multiple frames.",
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
      const state = frame === undefined ? undefined : joints(p, a.animation ?? "base", frame);
      return {
        data: {
          ...summary(p),
          palette: p.palette,
          materials: p.materials,
          rig: p.rig,
          volumes: p.volumes,
          bones: p.bones,
          library: p.poses,
          sheets: p.sheets,
          drawingSources: a.allLayers ? p.drawings : undefined,
          instances: a.allLayers ? p.placements : p.placements?.filter((i) => i.layer === a.layer),
          pivots: p.layers.map((l) => l.pivot ?? null),
          source: a.allLayers ? p.layers : selected,
          timeline:
            frame === undefined || !timeline
              ? timeline
              : {
                  frame,
                  ms: timeline.durations[frame],
                  camera: cameraFrame(timeline, frame),
                  physics: timeline.actors?.some((actor) => actor.body)
                    ? physicsFrame(new Renderer(store.load), timeline, frame)
                    : undefined,
                  action: timeline.action,
                  effects: timeline.effects?.filter(
                    (e) => frame >= (e.start ?? 0) && frame <= (e.end ?? Infinity),
                  ),
                  joints: (timeline.targets || timeline.keys) && Object.fromEntries(state!.limbs),
                  bones: timeline.keys && Object.fromEntries(state!.bones),
                  volumes: state!.volumes.length ? state!.volumes : undefined,
                  collisions: state!.volumes.length || timeline.keys?.ik3 ? contacts(p, state!) : undefined,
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
    "PNG contact sheets. Use animations for up to four clips in ONE call, or animation for one. Up to 16 frames. skeleton overlays rig (violet bones, white roots, pink joints, green ends, yellow locked feet, cyan body volumes, red collisions or missed limits), onion shows neighboring silhouettes. Use layer or region to zoom in.",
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
      skeleton: z.boolean().optional(),
      depth: z
        .boolean()
        .optional()
        .describe(
          "Depth map of sprite layers. Orange = near (+Z), white = zero, blue = far, dark grey = outside depth stack. Omits effects and final overlays. Does not count as final review.",
        ),
      layer: name.optional(),
      region: area.optional(),
    },
    (a) => {
      const p = store.load(a.project),
        renderer = new Renderer(store.load, a.depth),
        images: Buffer[] = [];
      const checked: ReturnType<typeof inspectClip>[] = [];
      const data = selected(a).map((key) => {
        const n = clip(p, key).durations.length;
        const selection = previewFrames(key, n, a.frames, (a.animations?.length ?? 0) > 1);
        const { image, ...layout } = preview(renderer, p, key, selection.frames, a);
        if (
          !a.layer &&
          !a.region &&
          !a.onion &&
          !a.depth &&
          selection.frames.includes(0) &&
          selection.frames.includes(n - 1)
        )
          checked.push(inspectClip(renderer, p, key, false));
        images.push(image);
        return { animation: key, ...selection, ...layout };
      });
      for (const check of checked) reviews.record(check, a.skeleton ? "skeleton" : "preview");
      return { images, data: a.animations ? data : data[0] };
    },
    true,
  );

  tool(
    "pixel_checks",
    "Inspect contour and cluster issues, flicker and visibility. Follow protected or named details e.g. details:[{name:'eye',layer:'head',at:[12,7]}]. Zooms into nearby frames. Review suggestions in context. Never edits the artwork.",
    { project: id, animation: name.optional(), ...detailOptions },
    ({ project, animation, ...options }) =>
      checkDetails(new Renderer(store.load), store.load(project), animation ?? "base", options),
    true,
  );
  tool(
    "analyze",
    "Check scene actors for foot slips, missed locks and loop resets. Report empty, clipped, duplicate frames, jumps and flicker. Review unreachable, detached, grip, contacts, below, slip, airborne, limited, boneLimits, lockMiss, abrupt (>90 degrees), folded, occluded (<25% of glove/shoe visible). motion.spatial identifies collisions, jumps and kneePops near extension. visibilityPops flags sudden reveals. Review intended impacts and occlusions visually. Use optimize_motion to compare corrections. Up to four clips.",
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
    "Final check before export. Returns analysis, normal contact sheet and, when available, a skeleton sheet per clip including scene actors. Look at images and loop, fix issues, repeat review after edits. Up to four clips.",
    { project: id, ...selection, scale: z.int().min(1).max(16).optional() },
    (a) => {
      const p = store.load(a.project),
        r = new Renderer(store.load),
        images: Buffer[] = [];
      const checked = selected(a).map((key) => {
        const inspection = inspectClip(r, p, key);
        const timeline = clip(p, key);
        const arms = inspection.data?.motion?.arms;
        const hidden = Object.values(arms?.handCoveredBy ?? {}).flatMap((by) =>
          Object.values(by).map((indices) => indices[0]),
        );
        const sceneFocus =
          inspection.data?.scene?.flatMap((actor) => [
            ...(actor.spatial?.focus ?? []),
            ...(actor.arms?.focus ?? []),
          ]) ?? [];
        const jumpFocus = inspection.data?.motion?.spatial?.focus ?? [];
        const pops = Object.values(inspection.data?.motion?.limbs ?? {}).flatMap(
          (l) => l.visibilityPops?.slice(0, 1) ?? [],
        );
        const depthFocus = Object.values(inspection.data?.motion?.limbs ?? {}).flatMap((l) =>
          l.depth
            ? [l.depthConflict?.[0], l.depthClamped?.[0], l.projectionAdjusted?.[0]].filter(
                (i): i is number => i !== undefined,
              )
            : [],
        );
        const frames = reviewFrames(key, timeline, [
          ...new Set([
            ...jumpFocus,
            ...pops,
            ...depthFocus,
            ...(arms?.focus ?? []),
            ...sceneFocus,
            ...hidden,
          ]),
        ]);
        const sheets = inspection.signatures.skeleton ? [false, true] : [false];
        for (const skeleton of sheets)
          images.push(preview(r, p, key, frames, { scale: a.scale, skeleton }).image);
        return {
          key,
          inspection,
          result: {
            animation: key,
            ...inspection.data,
            effects: timeline.effects?.map((e) => ({
              id: e.id,
              kind: e.kind,
              ...effectWindow(e, timeline.durations),
            })),
            previewFrames: frames,
            images: sheets.map((s) => (s ? "skeleton" : "normal")),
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

  tool("undo", "Undo the last successful project edit, including across restarts.", { project: id }, (a) =>
    changed(store.undo(a.project)),
  );

  tool(
    "export",
    "Run review first. Exports HTML, GIF, PNG frames and sprite sheet for each clip. By default protects reviewed exports against future changes, even by undo. Use protect=false for work in progress. This never removes existing locks. Omit animations for all including base. requireReview=false is for unchecked drafts.",
    {
      project: id,
      animations: z.array(name).min(1).max(32).optional(),
      requireReview: z.boolean().optional(),
      protect: z.boolean().optional(),
    },
    (a) => {
      const p = store.load(a.project);
      const keys = a.animations ?? Object.keys(p.animations);
      // Cache the same dependency snapshots for preflight and rendering.
      const r = new Renderer(store.load);
      const checks = keys.map((key) => {
        const inspected = inspectClip(r, p, key);
        return { key, missing: reviews.missing(inspected), integrity: inspected.integrity };
      });
      const pending = checks.filter((c) => c.missing.length);
      if (a.requireReview !== false && pending.length)
        throw Error(
          "Run review on the final clips (up to 4 at once), then export again. Missing or stale: " +
            pending.map((c) => c.key + " (" + c.missing.join(", ") + ")").join("; "),
        );
      if (a.protect && pending.length) throw Error("Run review before protecting a draft");
      const exported = checks.map(({ key, missing }) => ({
        ...exportClip(store, p, key, r),
        reviewed: !missing.length,
        ...(missing.length ? { missing } : {}),
      }));
      const locked =
        (a.protect ?? a.requireReview !== false) && !pending.length
          ? store.archive.lock(p.id, Object.fromEntries(checks.map((c) => [c.key, c.integrity])), "export")
          : store.archive.protected(p.id);
      return {
        data: exported.map((c) => ({
          ...c,
          protected: !!locked[c.animation],
          checkpoint: locked[c.animation],
        })),
      };
    },
  );
  return server;
}
serveStdio(createServer);
