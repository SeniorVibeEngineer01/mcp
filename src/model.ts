import { z } from "zod";
import { subpixel, validateSubpixel } from "./subpixel.js";
import { paint, Raster } from "./pixels.js";
import { drawings, placements, validateDrawings } from "./drawings.js";
import { actionState, validateAction } from "./action.js";
import { sheets, resolveViews } from "./views.js";
import { lights, materials, validateLights, validateMaterials } from "./lighting.js";
import { validateArticulation, validateHands } from "./hands.js";
import { camera, validateCamera } from "./camera.js";
import { body, simulate } from "./physics.js";

import { name, id, coord, size, point, palette, commands, index } from "./fields.js";
export { name, id, coord, size, point, palette, commands, index };
const depthValue = z.number().min(-2048).max(2048);
const direction = z
  .array(depthValue)
  .length(3)
  .pipe(z.tuple([depthValue, depthValue, depthValue]));
export const volumes = z
  .record(
    name,
    z.strictObject({
      bone: name.optional(),
      a: direction,
      b: direction.optional(),
      radius: z.number().min(0.1).max(512),
      exclude: z.array(name).max(64).optional(),
    }),
  )
  .describe(
    "Named body capsules. a,b=[bind x,y,local z], radius in pixels. Omit b for a sphere. Optional bone follows the skeleton. exclude lists limbs allowed to pass through this volume. Replaces all volumes, {} clears.",
  );
const jointDepth = z
  .array(depthValue)
  .length(3)
  .pipe(z.tuple([depthValue, depthValue, depthValue]));
const depthPath = (size: 2 | 4) => {
  const row = size === 4 ? "[frame, rootZ, elbowOrKneeZ, wristOrAnkleZ]" : "[frame, offsetZ]";
  return z.record(
    name,
    z
      .array(
        z
          .array(depthValue)
          .length(size, "Expected " + row)
          .describe(row),
      )
      .max(180),
  );
};
export const layer = z.strictObject({
  name,
  plane: z
    .boolean()
    .optional()
    .describe(
      "For bone-bound flat art: project the drawing with keys.turn, including per-pixel depth. Default false keeps sprite artwork facing the viewer as sockets turn.",
    ),
  z: depthValue
    .optional()
    .describe(
      "Depth offset in pixels. Positive toward camera. z:0 includes this layer in the depth-sorted stack.",
    ),
  pivot: point.optional(),
  ops: commands,
  eyes: z
    .array(point)
    .max(8)
    .optional()
    .describe(
      "Eye pixels on a face layer before motion, e.g. [[14,8]]. Used for arm visibility checks. [] disables face detection on this layer.",
    ),
  rotation: z
    .enum(["nearest", "stable"])
    .optional()
    .describe("Default nearest. Stable protects pixel art details during rotation."),
  protect: z
    .array(point)
    .max(64)
    .optional()
    .describe("Source pixel coordinates to preserve in stable mode, e.g. an eye or buckle."),
  visible: z.boolean().optional(),
  onlyIn: z.array(name).max(32).optional(),
});
export const count = z.int().min(1).max(180);
export const duration = z.int().min(20).max(5000).multipleOf(10);
const pose = z.union([z.array(coord).min(2).max(3), z.literal(false)]);
export const tracks = z.record(name, z.array(pose).min(1).max(180));
export const bones = z.record(
  name,
  z.strictObject({
    pivot: point,
    z: depthValue.optional().describe("Rest depth relative to the parent bone, in pixels."),
    parent: name.optional(),
    layers: z.array(name).max(64).optional(),
    limit: point.optional(),
    lag: z.int().min(0).max(179).optional(),
    drag: z.number().min(-20).max(20).optional(),
  }),
);
const curves = z.record(name, z.array(z.array(coord).min(3).max(4)).min(1).max(180));
const unit = z.number().min(0).max(1);
const segment = z.strictObject({
  frame: index
    .optional()
    .describe(
      "Start key of the segment, including the last-to-first segment. Omit for default easing on this channel.",
    ),
  ease: z
    .union([z.enum(["linear", "smooth", "step"]), z.array(unit).length(4)])
    .optional()
    .describe("Cubic time curve [x1,y1,x2,y2] in 0..1 or a named mode"),
  via: z
    .array(point)
    .length(2)
    .optional()
    .describe(
      "Two cubic spatial controls for this segment. Absolute pixels on IK or local offsets on bones.",
    ),
});
const shapes = z.record(name, z.array(segment).max(181));
export type Segment = z.infer<typeof segment>;
export const keys = z.strictObject({
  turn: z
    .record(name, z.array(z.array(z.number().min(-180).max(180)).min(2).max(3)).max(180))
    .optional()
    .describe(
      "Spatial bone rotation [frame,yaw,pitch?] degrees. Positive yaw brings the right shoulder/hip forward, positive pitch the bottom. Inherited around the bone pivot. [] resets.",
    ),
  ik3: z
    .record(
      name,
      z
        .array(
          z
            .array(depthValue)
            .min(4, "Expected [frame,x,y,z,optional held angle]")
            .max(5, "Expected [frame,x,y,z,optional held angle]")
            .describe("[frame,x,y,z,optional held angle]"),
        )
        .min(1)
        .max(180),
    )
    .optional()
    .describe(
      "3D wrist or ankle targets [frame,x,y,z,optional held angle] in absolute sprite pixels, +Z toward camera. Alternate driver to ik/fk/depth. Solves the elbow/knee using rig pole and avoids volumes.",
    ),
  depth: depthPath(4)
    .optional()
    .describe(
      "2.5D IK or FK limbs. [frame,rootZ,elbowOrKneeZ,wristOrAnkleZ] relative to the socket in px. Positive toward camera. Example {arm:[[0,-2,-2,-2],[6,-2,1,6]]}. Automatically shortens and depth-sorts. [] resets one limb.",
    ),
  boneZ: depthPath(2)
    .optional()
    .describe(
      "Bone depth offsets [frame,z] added to rest depth. Inherited by children, layers and limbs. [] resets one channel.",
    ),
  curves: z
    .strictObject({ bones: shapes.optional(), ik: shapes.optional(), fk: shapes.optional() })
    .optional()
    .describe(
      "Per-channel easing and spatial paths, e.g. {ik:{arm:[{frame:0,via:[[10,8],[22,4]],ease:[0.3,0,0.6,1]}]}}. [] clears a channel.",
    ),
  roll: z
    .record(name, z.array(z.int().min(-75).max(75)).min(1).max(180))
    .optional()
    .describe(
      "Signed shoe angles per leg and frame. Positive clockwise. Plant with locks or use gait footRoll.",
    ),
  bones: curves.optional(),
  ik: curves.optional(),
  fk: curves.optional(),
  locks: z.record(name, z.array(z.strictObject({ start: index, end: index, x: coord })).max(90)).optional(),
  interpolation: z.enum(["linear", "smooth", "step"]).optional(),
});
const channels = z.record(name, z.array(coord).min(2).max(3));
const limbControls = {
  softness: z
    .number()
    .min(0)
    .max(512)
    .nullable()
    .optional()
    .describe(
      "Soft IK distance in px. Holds until changed. 0 disables easing, null restores the rig setting. No effect on FK, planted feet or grips.",
    ),
  bend: z
    .enum(["left", "right"])
    .nullable()
    .optional()
    .describe("Elbow side for this clip. null restores rig bend."),
  shoulder: z
    .number()
    .min(0)
    .max(3)
    .optional()
    .describe("IK shoulder follow in pixels (0–3). Zero keeps the socket fixed."),
};
const savedPose = z.strictObject({
  endZ: z.record(name, z.number()).optional(),
  ik3: z.record(name, z.array(depthValue).min(3).max(4)).optional(),
  turn: z.record(name, z.array(z.number().min(-180).max(180)).length(2)).optional(),
  depth: z.record(name, jointDepth).optional(),
  boneZ: z.record(name, depthValue).optional(),
  articulation: z
    .record(
      name,
      z.strictObject({
        ...limbControls,
        hand: name.nullable().optional(),
        angle: coord.optional(),
        upper: z.number().min(0.1).max(1).optional(),
        lower: z.number().min(0.1).max(1).optional(),
      }),
    )
    .optional(),
  roll: z.record(name, z.int().min(-75).max(75)).optional(),
  bones: channels,
  ik: channels,
  fk: channels,
  ends: channels.optional(),
});
const thickness = z.int().min(1).max(20);
const handDrawing = z.strictObject({
  grid: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^[A-Za-z0-9.]+(\/[A-Za-z0-9.]+)*$/),
  pivot: point.optional().describe("Wrist [column,row] in the drawing, starting at zero. Default center."),
  follow: z
    .enum(["lower", "angle", "fixed"])
    .optional()
    .describe(
      "Default lower follows the forearm from down. angle follows the prop angle. fixed stays upright.",
    ),
});
const fraction = z
  .number()
  .min(0.1)
  .max(1, "Use a length factor from 0.1 to 1, e.g. 0.8 for 80% of the segment length");
export const articulation = z
  .record(
    name,
    z
      .array(
        z.strictObject({
          frame: index,
          ...limbControls,
          hand: name.nullable().optional(),
          angle: coord.optional().describe("Additional clockwise hand rotation in degrees."),
          upper: fraction.optional(),
          lower: fraction.optional(),
        }),
      )
      .max(180),
  )
  .describe(
    "Per-limb held keys, e.g. {arm:[{frame:0,hand:'open'},{frame:4,hand:'fist'}]}. Each field holds until changed. null restores the rig hand. upper/lower shorten lengths (0.1 to 1). [] clears one track.",
  );
export const limb = z.strictObject({
  pole: direction
    .optional()
    .describe(
      "Preferred elbow/knee direction [dx,dy,dz] in socket axes for ik3. E.g. [0,1,-1] points down and back.",
    ),
  collisionRadius: z
    .number()
    .min(0)
    .max(64)
    .optional()
    .describe(
      "Limb capsule radius in pixels. Default half width. 0 disables collision checks for this limb.",
    ),
  z: jointDepth
    .optional()
    .describe(
      "2.5D rest depths [root,joint,end] relative to the driving bone, in pixels. Equal values move a whole limb without foreshortening.",
    ),
  depthLimits: z
    .strictObject({
      upper: point.optional(),
      lower: point.optional(),
      flex: point.optional(),
    })
    .optional()
    .describe(
      "Signed upper/lower tilt limits [-90,90] from drawing plane, plus true spatial flex [0,180] in degrees. Each field is [min,max].",
    ),
  hands: z
    .record(name, handDrawing)
    .optional()
    .describe(
      "Named arm poses. Each grid uses palette pixels, . transparent, / next row. Use hand or animate.articulation to select.",
    ),
  hand: name.optional().describe("Default drawing from hands. Overrides tip."),
  taper: z.array(thickness).length(3).optional().describe("Widths [root, joint, wrist or ankle] in pixels."),
  softness: z
    .number()
    .min(0)
    .max(512)
    .optional()
    .describe("Soft IK zone in pixels before full extension. Defaults to zero. Pins and grips stay exact."),
  correctives: z
    .array(
      z.strictObject({
        flex: point.optional(),
        swing: point.optional(),
        at: z.enum(["joint", "root", "end"]).optional(),
        offset: point.optional(),
        follow: z.enum(["upper", "lower"]).optional(),
        grid: z
          .string()
          .min(1)
          .max(1024)
          .regex(/^[A-Za-z0-9.\-]+(\/[A-Za-z0-9.\-]+)*$/),
      }),
    )
    .max(32)
    .optional()
    .describe(
      "Pose corrections in draw order. Inclusive flex and/or local swing ranges in degrees. Center a palette grid on the joint (or root/end), optional offset. / next row, . keep, - erase. follow rotates from down.",
    ),
  parent: name,
  kind: z.enum(["arm", "leg"]),
  humanFacing: z
    .enum(["left", "right"])
    .optional()
    .describe(
      "Optional human arm limits for a side view. Direction the character faces. Explicit swing/flex take precedence.",
    ),
  root: point,
  upper: size,
  lower: size,
  bend: z.enum(["left", "right"]),
  width: z.int().min(2).max(20),
  colors: z.string().regex(/^[A-Za-z0-9]{4}$/),
  tip: z
    .string()
    .min(1)
    .max(1024)
    .regex(/^[A-Za-z0-9.]+(\/[A-Za-z0-9.]+)*$/)
    .optional(),
  held: name.optional(),
  socket: name.optional(),
  swing: point.optional(),
  flex: point.optional(),
});
export const rig = z.record(name, limb);
export const targets = z.record(name, z.array(z.array(coord).min(2).max(3)).min(1).max(180));
export const speed = z.number().min(-2048).max(2048);
export const ground = z.strictObject({ y: z.int().min(0).max(511), advanceX: speed.optional() });
export const cels = z.record(z.string().regex(/^(0|[1-9]\d?)$|^1[0-7]\d$/), commands);
export const layerCels = z.record(name, cels);
export const actor = z.strictObject({
  body: body.optional(),
  project: id,
  animation: name,
  x: coord,
  y: coord,
  flip: z.boolean().optional(),
  cycles: z
    .union([z.int().min(1).max(180), z.literal("fit")])
    .optional()
    .describe(
      "Fit complete sprite cycles into the scene. fit chooses nearest whole cycle count. Omit for native speed.",
    ),
  groundY: z.int().min(0).max(511).optional().describe("Sole row in scene pixels"),
  plantFeet: z
    .boolean()
    .optional()
    .describe("Pin grounded feet in scene space during each stance. Check scene analysis for reach."),
  offsetMs: z.int().min(0).max(1_000_000).optional(),
  path: z
    .array(
      z
        .array(coord)
        .length(3)
        .pipe(z.tuple([index, coord, coord])),
    )
    .max(180)
    .optional(),
});
export const kinds = [
  "rain",
  "snow",
  "leaves",
  "fog",
  "fireflies",
  "fire",
  "smoke",
  "sparks",
  "splash",
  "ripple",
  "dust",
  "impact",
  "magic",
] as const;
export const effect = z.strictObject({
  id: name.describe("Stable, unique effect name in this clip."),
  kind: z.enum(kinds),
  start: index.optional().describe("First frame, zero-based. Default 0."),
  end: index.optional().describe("Last frame, inclusive. Default last clip frame."),
  at: point.optional().describe("Origin [x,y], default canvas center. With anchor, local offset instead."),
  actor: z
    .int()
    .min(0)
    .max(15)
    .optional()
    .describe("Zero-based scene actor. Anchor to its center, bone or limb."),
  bone: name.optional().describe("Follow a bone pivot. The offset rotates with it."),
  limb: name.optional().describe("Follow a driven limb. Hidden poses hide the effect."),
  joint: z.enum(["root", "joint", "end"]).optional().describe("Limb location. Default end (hand or ankle)."),
  plane: z
    .enum(["back", "middle", "front"])
    .optional()
    .describe("Behind layers, between layers and actors, or above actors (default). Cels stay on top."),
  colors: z
    .string()
    .regex(/^[A-Za-z0-9]{1,8}$/)
    .optional()
    .describe("Palette letters from dark to bright. Omit for built-in colors."),
  count: z.int().min(1).max(256).optional().describe("Particle count. Omit for the preset's density."),
  radius: z
    .int()
    .min(1)
    .max(128)
    .optional()
    .describe("Size in pixels. Weather covers the canvas if omitted and unanchored."),
  wind: z.int().min(-128).max(128).optional().describe("Horizontal drift in pixels, negative left."),
  cycles: z
    .int()
    .min(1)
    .max(32)
    .optional()
    .describe(
      "Complete repetitions over the window. Bursts default to one, ambient effects adapt to the duration.",
    ),
  seed: z.int().min(0).max(4294967295).optional().describe("Defaults to a stable seed from id."),
});
export const effects = z.array(effect).max(24);
export type Effect = z.infer<typeof effect>;
export const poseMark = z.strictObject({ frame: index, pose: name });
export const posePlanState = z.strictObject({
  stage: z.enum(["block", "breakdown", "tween"]),
  main: z.array(poseMark).min(2).max(16),
  breakdowns: z.array(poseMark).max(48),
});
const animation = z.strictObject({
  camera: camera.optional(),
  lights: lights.optional(),
  action: actionState.optional(),
  articulation: articulation.optional(),
  posePlan: posePlanState.optional(),
  subpixel: subpixel.optional(),
  effects: effects.optional(),
  durations: z.array(duration).min(1).max(180),
  layerSources: z.array(name).min(1).max(180).optional(),
  drawingFrames: z.array(index).min(1).max(180).optional(),
  tracks,
  cels,
  layerCels: layerCels.optional(),
  actors: z.array(actor).max(16).optional(),
  targets: targets.optional(),
  ground: ground.optional(),
  keys: keys.optional(),
});
export const projectSchema = z.strictObject({
  materials: materials.optional(),
  sheets: sheets.optional(),
  drawings: drawings.optional(),
  placements: placements.optional(),
  version: z.literal(1),
  id,
  width: size,
  height: size,
  palette,
  layers: z.array(layer).max(64),
  rig: rig.optional(),
  volumes: volumes.optional(),
  bones: bones.optional(),
  poses: z.record(name, savedPose).optional(),
  animations: z.record(name, animation),
});
export type Project = z.infer<typeof projectSchema>;
export type Animation = z.infer<typeof animation>;
export type Actor = z.infer<typeof actor>;
export type Layer = z.infer<typeof layer>;
export type Limb = z.infer<typeof limb>;
export type Keys = z.infer<typeof keys>;
export type SavedPose = z.infer<typeof savedPose>;

export function newProject(
  input: Pick<Project, "id" | "width" | "height" | "palette"> & { layers?: Layer[] },
): Project {
  return projectSchema.parse({
    ...input,
    version: 1,
    layers: input.layers ?? [],
    animations: {
      base: { durations: [100], tracks: {}, cels: {} },
    },
  });
}

export function clip(p: Project, key: string) {
  const a = p.animations[key];
  if (!a || !Object.hasOwn(p.animations, key)) throw Error("Unknown animation " + key + " in " + p.id);
  return a;
}

export function included(layer: Layer, key: string, a?: Animation, i = 0) {
  return (
    !layer.onlyIn?.length || layer.onlyIn.includes(key) || layer.onlyIn.includes(a?.layerSources?.[i] ?? key)
  );
}

export function setLayers(p: Project, layers: Layer[], replace = false) {
  for (const patch of layers) {
    const current = p.layers.find((l) => l.name === patch.name);
    if (!current) p.layers.push(structuredClone(patch));
    else {
      const ops = replace ? patch.ops : current.ops.concat(patch.ops);
      Object.assign(current, patch, { ops });
    }
  }
}

export function animate(p: Project, key: string, patch: Partial<Animation>, replace = false) {
  if (key === "base") throw Error("base is reserved for the unanimated drawing");
  const prev = replace ? undefined : p.animations[key];
  const durations = patch.durations ?? prev?.durations;
  if (!durations) throw Error("Set frame count or durations for a new animation");
  const actors = patch.actors ?? prev?.actors;
  const view = patch.camera ?? prev?.camera;
  const layerSources = patch.layerSources ?? prev?.layerSources;
  const drawingFrames = patch.drawingFrames ?? prev?.drawingFrames;
  const ground = patch.ground ?? prev?.ground;
  const targets = { ...prev?.targets, ...patch.targets };
  const controls = { ...prev?.articulation, ...patch.articulation };
  for (const [k, list] of Object.entries(controls)) if (!list.length) delete controls[k];
  const articulated = Object.keys(controls).length > 0;
  const keyed =
    prev?.keys || patch.keys
      ? mergeKeys(prev?.keys, patch.keys)
      : articulated && !Object.keys(targets).length
        ? {}
        : undefined;
  for (const k of Object.keys(patch.targets ?? {})) {
    if (patch.keys?.ik?.[k] || patch.keys?.fk?.[k] || patch.keys?.ik3?.[k])
      throw Error("Choose one of targets, ik, ik3 or fk for " + k);
    if (keyed?.ik3) delete keyed.ik3[k];
    if (keyed?.ik) delete keyed.ik[k];
    if (keyed?.fk) delete keyed.fk[k];
    if (keyed?.curves?.ik) delete keyed.curves.ik[k];
    if (keyed?.curves?.fk) delete keyed.curves.fk[k];
  }
  for (const k of [
    ...Object.keys(patch.keys?.ik ?? {}),
    ...Object.keys(patch.keys?.fk ?? {}),
    ...Object.keys(patch.keys?.ik3 ?? {}),
  ])
    delete targets[k];
  const patches = { ...prev?.layerCels };
  for (const [layer, frames] of Object.entries(patch.layerCels ?? {})) {
    patches[layer] = { ...patches[layer], ...frames };
  }
  const shade = patch.subpixel ?? prev?.subpixel;
  const fx = patch.effects ?? prev?.effects;
  const action = patch.action ?? prev?.action;
  const lighting = patch.lights ?? prev?.lights;
  p.animations[key] = {
    ...(view ? { camera: view } : {}),
    ...(lighting?.length ? { lights: lighting } : {}),
    ...(action ? { action } : {}),
    durations,
    ...(articulated ? { articulation: controls } : {}),
    ...(prev?.posePlan ? { posePlan: prev.posePlan } : {}),
    ...(shade?.length ? { subpixel: shade } : {}),
    ...(fx?.length ? { effects: fx } : {}),
    tracks: { ...prev?.tracks, ...patch.tracks },
    cels: { ...prev?.cels, ...patch.cels },
    ...(actors ? { actors } : {}),
    ...(layerSources ? { layerSources } : {}),
    ...(drawingFrames ? { drawingFrames } : {}),
    ...(ground ? { ground } : {}),
    ...(keyed ? { keys: keyed } : {}),
    ...(Object.keys(targets).length ? { targets } : {}),
    ...(Object.keys(patches).length ? { layerCels: patches } : {}),
  };
}

// A channel update replaces its full curve. Other bones and limbs stay untouched.
function mergeKeys(prev?: Keys, patch?: Keys): Keys {
  const result: Keys = structuredClone({ ...prev, ...patch });
  for (const channel of ["bones", "ik", "ik3", "fk", "locks", "roll", "depth", "boneZ", "turn"] as const) {
    if (prev?.[channel] && patch?.[channel])
      Object.assign(result, { [channel]: structuredClone({ ...prev[channel], ...patch[channel] }) });
  }
  for (const field of ["depth", "boneZ", "turn"] as const) {
    const paths = result[field];
    if (!paths) continue;
    for (const [k, v] of Object.entries(paths)) if (!v.length) delete paths[k];
    if (!Object.keys(paths).length) delete result[field];
  }
  if (result.curves) {
    for (const channel of ["bones", "ik", "fk"] as const) {
      const existing = prev?.curves?.[channel];
      if (existing) result.curves[channel] = structuredClone({ ...existing, ...patch?.curves?.[channel] });
    }
    for (const [a, b] of [
      ["ik", "fk"],
      ["fk", "ik"],
    ] as const) {
      const other = result.curves[b];
      if (other)
        for (const key of Object.keys(patch?.[a] ?? {})) if (!patch?.curves?.[b]?.[key]) delete other[key];
    }
  }
  for (const k of Object.keys(patch?.ik ?? {})) {
    if (result.ik3) delete result.ik3[k];
    if (patch?.fk?.[k]) throw Error("Choose ik or fk for " + k);
    if (result.fk) {
      result.fk = { ...result.fk };
      delete result.fk[k];
    }
  }
  for (const k of Object.keys(patch?.fk ?? {})) {
    if (result.ik3) delete result.ik3[k];
    if (result.ik) {
      result.ik = { ...result.ik };
      delete result.ik[k];
    }
  }
  for (const k of Object.keys(patch?.ik3 ?? {})) {
    if (patch?.ik?.[k] || patch?.fk?.[k] || patch?.depth?.[k]?.length)
      throw Error("Choose ik3 or planar ik/fk with depth for " + k);
    if (result.ik) delete result.ik[k];
    if (result.fk) delete result.fk[k];
    if (result.depth) delete result.depth[k];
    if (result.curves?.ik) delete result.curves.ik[k];
    if (result.curves?.fk) delete result.curves.fk[k];
  }
  return result;
}

function range(bounds: number[] | undefined, k: string, min = -180, max = 180) {
  if (bounds && (bounds[0] > bounds[1] || bounds[0] < min || bounds[1] > max))
    throw Error("Invalid angle range: " + k);
}

function validateBones(p: Project, names: Set<string>, driven: Set<string>) {
  const bound = new Set<string>(),
    bones = p.bones ?? {};
  if (Object.keys(bones).length > 96) throw Error("At most 96 bones");
  for (const [key, b] of Object.entries(bones)) {
    const seen = new Set<string>();
    for (let k: string | undefined = key; k; k = bones[k].parent) {
      if (!Object.hasOwn(bones, k)) throw Error("Unknown bone " + k);
      if (seen.has(k)) throw Error("Bone cycle at " + k);
      seen.add(k);
    }
    if (b.pivot[0] < 0 || b.pivot[0] >= p.width || b.pivot[1] < 0 || b.pivot[1] >= p.height)
      throw Error("Bone pivot outside canvas: " + key);
    range(b.limit, key);
    if ((b.drag || b.lag) && !b.parent) throw Error("Secondary motion requires parent: " + key);
    for (const l of b.layers ?? []) {
      if (!names.has(l) || driven.has(l) || bound.has(l))
        throw Error("Bone layer must exist and have exactly one driver: " + l);
      bound.add(l);
    }
  }
  if (Object.keys(p.volumes ?? {}).length > 32) throw Error("At most 32 body volumes");
  for (const [key, v] of Object.entries(p.volumes ?? {})) {
    if (v.bone && !bones[v.bone]) throw Error("Unknown volume bone: " + key);
    for (const k of v.exclude ?? []) if (!p.rig?.[k]) throw Error("Unknown excluded limb: " + k);
  }
  for (const [k, l] of Object.entries(p.rig ?? {})) {
    if (l.pole && !l.pole.some(Boolean)) throw Error("Zero pole direction: " + k);
    if (l.depthLimits) {
      range(l.depthLimits.upper, k + " upper tilt", -90, 90);
      range(l.depthLimits.lower, k + " lower tilt", -90, 90);
      range(l.depthLimits.flex, k + " spatial flex", 0);
    }
    if (l.humanFacing && l.kind !== "arm") throw Error("Human arm limits require an arm: " + k);
    range(l.swing, k);
    range(l.flex, k, 0);
    if (l.socket && !bones[l.socket]) throw Error("Unknown socket bone: " + l.socket);
  }
  if (Object.keys(p.poses ?? {}).length > 128) throw Error("At most 128 saved poses");
  for (const pose of Object.values(p.poses ?? {}))
    for (const group of [
      "bones",
      "ik",
      "ik3",
      "fk",
      "ends",
      "endZ",
      "roll",
      "depth",
      "boneZ",
      "turn",
    ] as const)
      for (const k of Object.keys(pose[group] ?? {}))
        if (!(group === "bones" || group === "boneZ" || group === "turn" ? p.bones : p.rig)?.[k])
          throw Error("Unknown pose channel " + k);
  return bound;
}

function validateKeys(p: Project, a: Animation, bound: Set<string>) {
  const keys = a.keys;
  if (!keys) return;
  const n = a.durations.length;
  for (const l of bound) if (a.tracks[l]) throw Error("Use bone keys instead of tracks on bound layer " + l);
  for (const field of ["depth", "boneZ", "turn", "ik3"] as const)
    for (const [k, path] of Object.entries(keys[field] ?? {})) {
      if ((field === "boneZ" || field === "turn") && !p.bones?.[k]) throw Error("Unknown depth bone: " + k);
      if (field === "ik3" && (a.targets?.[k] || keys.ik?.[k] || keys.fk?.[k] || keys.depth?.[k]))
        throw Error("Multiple limb drivers: " + k);
      let prev = -1;
      for (const [i] of path) {
        if (!Number.isInteger(i) || i <= prev || i >= n)
          throw Error("Depth keyframes must increase within clip: " + k);
        prev = i;
      }
    }
  for (const group of ["bones", "ik", "fk"] as const)
    for (const [k, path] of Object.entries(keys[group] ?? {})) {
      if (!(group === "bones" ? p.bones : p.rig)?.[k]) throw Error("Unknown " + group + " channel: " + k);
      if (group !== "bones" && (a.targets?.[k] || (keys.ik?.[k] && keys.fk?.[k])))
        throw Error("Multiple limb drivers: " + k);
      let last = -1;
      for (const [frame] of path) {
        if (frame <= last || frame >= n) throw Error("Keyframes must increase within the clip: " + k);
        last = frame;
      }
    }
  for (const kind of ["bones", "ik", "fk"] as const) {
    for (const [key, segments] of Object.entries(keys.curves?.[kind] ?? {})) {
      const path = keys[kind]?.[key];
      if (!path) throw Error("Missing " + kind + " keys for curve " + key);
      const used = new Set<number>();
      for (const { frame, ease, via } of segments) {
        const id = frame ?? -1;
        if (used.has(id)) throw Error("Duplicate curve for " + key + " at " + id);
        used.add(id);
        if (frame !== undefined && !path.some((k) => k[0] === frame))
          throw Error("Start curve at a key of " + key);
        if (!ease && !via) throw Error("Set ease or via on " + key);
        if (via && (kind === "fk" || frame === undefined || path.length < 2))
          throw Error("Spatial via requires a start frame and two or more IK or bone keys: " + key);
      }
    }
  }
  for (const [k, locks] of Object.entries(keys.locks ?? {})) {
    if (!locks.length) continue;
    if (!a.ground || p.rig?.[k]?.kind !== "leg") throw Error("Foot locks require a leg and ground: " + k);
    if (
      !a.targets?.[k] &&
      !keys.ik?.[k] &&
      !keys.ik3?.[k] &&
      !keys.fk?.[k] &&
      !p.animations.base.targets?.[k]
    )
      throw Error("Foot locks require rest or targets: " + k);
    const used = new Set<number>();
    for (const lock of locks) {
      if (lock.start >= n || lock.end >= n) throw Error("Foot lock outside clip: " + k);
      for (let i = lock.start; ; i = (i + 1) % n) {
        if (used.has(i)) throw Error("Overlapping foot locks: " + k);
        used.add(i);
        if (i === lock.end) break;
      }
    }
  }
}

function validateEffects(p: Project, a: Animation, load: (id: string) => Project) {
  const seen = new Set<string>();
  const sprites = new Map<string, Project>();
  for (const e of a.effects ?? []) {
    if (seen.has(e.id)) throw Error("Duplicate effect id " + e.id);
    seen.add(e.id);
    const first = e.start ?? 0,
      last = e.end ?? a.durations.length - 1;
    if (first > last || last >= a.durations.length) throw Error("Effect window outside clip: " + e.id);
    if ((e.cycles ?? 1) > last - first + 1) throw Error("More cycles than frames for effect " + e.id);
    for (const c of e.colors ?? "")
      if (!p.palette[c]) throw Error("Unknown effect color " + c + " in " + e.id);
    if (e.limb && e.bone) throw Error("Choose either bone or limb for effect " + e.id);
    if (e.joint && !e.limb) throw Error("An effect joint requires a limb: " + e.id);
    let sprite = p,
      source = a;
    if (e.actor !== undefined) {
      const actor = a.actors?.[e.actor];
      if (!actor) throw Error("Unknown actor for effect " + e.id);
      sprite = sprites.get(actor.project) ?? load(actor.project);
      sprites.set(actor.project, sprite);
      source = clip(sprite, actor.animation);
    }
    if (e.bone && !sprite.bones?.[e.bone]) throw Error("Unknown effect bone " + e.bone);
    const k = e.limb;
    if (
      k &&
      !(
        sprite.rig?.[k] &&
        (source.targets?.[k] ||
          source.keys?.ik?.[k] ||
          source.keys?.ik3?.[k] ||
          source.keys?.fk?.[k] ||
          source.keys?.locks?.[k]?.length ||
          (source.keys && !source.tracks[k] && sprite.animations.base.targets?.[k]))
      )
    )
      throw Error("Unknown or inactive effect limb " + k);
  }
}

export function validate(p: Project, load: (id: string) => Project) {
  const names = new Set(p.layers.map((l) => l.name));
  if (names.size !== p.layers.length) throw Error("Duplicate layer name");
  if (p.materials) validateMaterials(p, names);
  if (Object.keys(p.sheets ?? {}).length > 32) throw Error("At most 32 model sheets");
  for (const rows of Object.values(p.sheets ?? {})) resolveViews(p, rows, load);
  if (p.drawings || p.placements) validateDrawings(p, load, names);
  if (Object.keys(p.animations).length > 32 || !p.animations.base)
    throw Error("Expected base and at most 32 animations");
  if (p.layers.length * p.width * p.height > 8_000_000) throw Error("Too many large layers");
  const driven = new Set(Object.keys(p.rig ?? {}));
  for (const [key, def] of Object.entries(p.rig ?? {})) {
    if (!names.has(key) || !names.has(def.parent)) throw Error("Unknown limb or parent layer: " + key);
    if (def.root[0] < 0 || def.root[0] >= p.width || def.root[1] < 0 || def.root[1] >= p.height)
      throw Error("Root outside project: " + key);
    if ((def.softness ?? 0) > def.upper + def.lower) throw Error("Softness exceeds reach: " + key);
    for (const c of def.correctives ?? []) {
      if (!c.flex && !c.swing) throw Error("Choose flex or swing for a corrective: " + key);
      range(c.flex, key, 0);
      range(c.swing, key);
      const rows = c.grid.split("/");
      if (rows.length > 31 || rows.some((row) => row.length > 31 || row.length !== rows[0].length))
        throw Error("Corrective needs equal rows up to 31x31: " + key);
      for (const token of c.grid)
        if (!"./-".includes(token) && !p.palette[token]) throw Error("Unknown corrective color " + token);
    }
    if (def.held) {
      if (driven.has(def.held) || !p.layers.find((l) => l.name === def.held)?.pivot)
        throw Error("Held layer needs its own grip pivot and only one owner: " + def.held);
      driven.add(def.held);
    }
    if (def.hands || def.hand) validateHands(p, key, def);
    if (def.tip) {
      const rows = def.tip.split("/");
      if (rows.length > 31 || rows.some((row) => row.length > 31)) throw Error("Max tip size 31x31");
    }
    for (const c of def.colors + (def.tip ?? ""))
      if (c !== "." && c !== "/" && !p.palette[c]) throw Error("Unknown limb color " + c);
  }
  for (const def of Object.values(p.rig ?? {}))
    if (driven.has(def.parent)) throw Error("Parent must be an independent layer: " + def.parent);
  const bound = validateBones(p, names, driven);
  for (const l of p.layers) {
    paint(new Raster(p.width, p.height), p.palette, l.ops);
    for (const [x, y] of l.eyes ?? [])
      if (x < 0 || x >= p.width || y < 0 || y >= p.height) throw Error("Eye outside canvas: " + l.name);
    const seen = new Set<number>();
    for (const [x, y] of l.protect ?? []) {
      if (x < 0 || x >= p.width || y < 0 || y >= p.height)
        throw Error("Protected pixel outside canvas: " + l.name);
      const i = y * p.width + x;
      if (seen.has(i)) throw Error("Duplicate protected pixel on " + l.name);
      seen.add(i);
    }
  }
  for (const [key, a] of Object.entries(p.animations)) {
    if (a.camera) validateCamera(p, a);
    if (a.action) validateAction(p, key);
    if (a.lights) validateLights(a);
    const n = a.durations.length;
    if (
      (a.layerSources && a.layerSources.length !== n) ||
      (a.drawingFrames && (!a.layerSources || a.drawingFrames.length !== n))
    )
      throw Error("Keep the transition length or regenerate it");
    if (a.ground && a.ground.y >= p.height) throw Error("Ground must be inside the canvas");
    validateKeys(p, a, bound);
    validateSubpixel(p, a);
    if (a.effects?.length) validateEffects(p, a, load);
    if (a.posePlan) {
      if (!a.keys) throw Error("A pose plan requires keyed animation");
      const used = new Set<number>();
      for (const { frame } of [...a.posePlan.main, ...a.posePlan.breakdowns]) {
        if (used.has(frame) || frame >= n) throw Error("Repeated or out-of-range pose plan frame " + frame);
        used.add(frame);
      }
    }
    const active = new Set([
      ...Object.keys(a.targets ?? {}),
      ...Object.keys(a.keys?.ik ?? {}),
      ...Object.keys(a.keys?.ik3 ?? {}),
      ...Object.keys(a.keys?.fk ?? {}),
      ...Object.keys(a.keys?.locks ?? {}).filter((k) => a.keys!.locks![k].length),
      ...(a.keys ? Object.keys(p.animations.base.targets ?? {}).filter((k) => !a.tracks[k]) : []),
    ]);
    for (const [k, path] of Object.entries(a.keys?.roll ?? {})) {
      if (!active.has(k) || p.rig?.[k]?.kind !== "leg" || path.length !== n)
        throw Error("Roll requires one angle per frame for an active leg: " + k);
    }
    if (a.articulation) validateArticulation(p, a, active);
    for (const k of Object.keys(a.keys?.depth ?? {}))
      if (!active.has(k)) throw Error("Depth requires an active IK, FK or rest limb: " + k);
    for (const k of active) {
      const def = p.rig?.[k];
      if (!def) throw Error("Define the limb with rig before setting targets: " + k);
      if (a.tracks[k] || (def.held && a.tracks[def.held]))
        throw Error("Targets replace motion tracks for limb and held item: " + k);
    }
    if (p.width * p.height * n > 18_000_000) throw Error("Clip exceeds 18 million pixels");
    for (const k of [...Object.keys(a.tracks), ...Object.keys(a.layerCels ?? {})])
      if (!names.has(k)) throw Error("Unknown layer " + k);
    for (const patch of [a.cels, ...Object.values(a.layerCels ?? {})]) {
      for (const [k, v] of Object.entries(patch)) {
        if (+k >= n) throw Error("Cel outside timeline: " + k);
        paint(new Raster(p.width, p.height), p.palette, v);
      }
    }
    for (const actor of a.actors ?? []) {
      if (actor.groundY !== undefined && actor.groundY >= p.height)
        throw Error("Actor groundY outside scene");
      if (actor.project === p.id || clip(load(actor.project), actor.animation).actors?.length)
        throw Error("Actors must reference a separate sprite, not a scene");
      let last = -1;
      for (const [i] of actor.path ?? []) {
        if (i <= last || i >= n) throw Error("Actor path needs increasing frame numbers within timeline");
        last = i;
      }
    }
    // Timing edits and restores must reject impossible paths before writing.
    if (a.actors?.some((actor) => actor.body)) simulate(a, load);
  }
}
