import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

test("stdio client negotiates the catalog and uses all tools", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "pixel-stdio-"));
  const client = new Client({ name: "test", version: "1" });
  t.after(async () => {
    await client.close();
    rmSync(root, { recursive: true, force: true });
  });
  const entry = fileURLToPath(new URL("../src/server.js", import.meta.url));
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [entry, root, "--trace"] }),
  );
  const tools = await client.listTools();
  const catalog = new Set(tools.tools.map((tool) => tool.name));
  assert.equal(catalog.size, tools.tools.length);
  for (const tool of tools.tools) assert.doesNotMatch(JSON.stringify(tool.inputSchema), /prefixItems/);
  const call = async (name: string, args: Record<string, unknown>, fail = false) => {
    catalog.delete(name);
    const r = await client.callTool({ name, arguments: args });
    assert.equal(Boolean(r.isError), fail, JSON.stringify(r.content).slice(0, 500));
    if (r.content[0].type !== "text") throw Error("missing text");
    return { data: fail ? r.content[0].text : JSON.parse(r.content[0].text), image: r.content[1] };
  };
  const sprite = { project: "pet" },
    scene = { project: "pond" },
    size = { width: 10, height: 10 };
  await call("create_project", { ...sprite, ...size, palette: { A: "23aaf0" } });
  await call("create_project", { ...scene, ...size, palette: {} });
  await call("draw", { ...sprite, layers: [{ name: "fin", pivot: [1, 1], ops: ["grid 1 1 A./AA"] }] });
  await call("draw", { ...sprite, layers: [{ name: "fin", ops: ["dot B 1 2"] }] }, true);
  await call("edit", { ...sprite, layers: [{ name: "fin", ops: ["move 1 1 3 3 1 1"] }] });
  await call("undo", sprite);
  await call("animate", {
    ...sprite,
    animation: "swim",
    frames: 3,
    tracks: {
      fin: [
        [0, 0],
        [1, 1],
        [2, 1, 15],
      ],
    },
  });
  await call("compose_scene", {
    ...scene,
    animation: "lake",
    frames: 3,
    actors: [{ ...sprite, animation: "swim", x: 1, y: 2 }],
  });
  assert.equal((await call("inspect", sprite)).data.clips.swim, 3);
  const pose = await call("inspect", { ...sprite, animation: "swim", frame: 2, region: [0, 0, 4, 4] });
  assert.deepEqual(pose.data.timeline.poses.fin, [2, 1, 15]);
  assert.equal(pose.data.timeline.tracks, undefined);
  assert.equal(pose.data.pixels.rows.length, 4);
  assert.equal((await call("inspect", { ...sprite, allLayers: true })).data.source[0].name, "fin");
  assert.equal((await call("preview", { ...sprite, animations: ["base", "swim"] })).data.length, 2);
  const batch = { ...sprite, animations: ["base", "swim"] };
  const mixed = (await call("preview", { ...batch, frames: [0, 1, 2] })).data;
  assert.deepEqual(mixed[0].skipped, [1, 2]);
  assert.deepEqual(mixed[1].frames, [0, 1, 2]);
  const relative = (await call("preview", { ...batch, frames: ["first", "middle", "last"] })).data;
  assert.deepEqual(
    relative.map((v: { frames: number[] }) => v.frames),
    [[0], [0, 1, 2]],
  );
  assert.match(
    (await call("preview", { ...sprite, animation: "swim", frames: [3] }, true)).data,
    /swim.*0\.\.2/,
  );
  const plan = await call("plan_timing", { ...sprite, durationMs: 32400, fps: 24 });
  assert.equal(plan.data.frames, 180);
  await call("animate", { ...sprite, animation: "long", durationMs: 32400, fps: 24 });
  assert.deepEqual(
    (await call("inspect", { ...sprite, animation: "long" })).data.timeline.durations,
    plan.data.durations,
  );
  assert.equal((await call("analyze", { ...sprite, animations: ["base", "swim"] })).data.swim.frames, 3);
  assert.equal((await call("preview", { ...scene, animation: "lake" })).image.type, "image");
  assert.deepEqual((await call("analyze", { ...scene, animation: "lake" })).data.empty, []);
  const result = await call("export", { ...scene, animations: ["lake"] });
  assert.ok(existsSync(join(result.data[0].path, "index.html")));
  assert.equal(result.data[0].reviewed, true);
  const lake = { ...scene, animations: ["lake"] };
  assert.equal(result.data[0].protected, true);
  assert.ok((await call("protection", { ...scene, action: "status" })).data.protected.lake);
  await call("protection", { ...lake, action: "unlock" });
  const savedLake = (await call("checkpoint", { ...scene, action: "save", label: "lake" })).data;
  assert.equal(
    (await call("compare", { ...scene, animation: "lake", checkpoint: savedLake.checkpoint })).data.identical,
    true,
  );
  assert.equal(
    (await call("inspect_batch", { ...sprite, animation: "swim", colors: ["23aaf0"] })).data.frames.length,
    3,
  );
  await call("draw", { ...sprite, layers: [{ name: "fin", ops: ["dot A 3 2"] }] });
  assert.match((await call("export", lake, true)).data, /review.*lake/);
  await call("analyze", lake);
  assert.match((await call("export", lake, true)).data, /preview/);
  const proof = await call("review", lake);
  assert.equal(proof.image.type, "image");
  assert.equal(proof.data.lake.scene[0].loop.differingPixels, 0);
  await call("draw", { ...sprite, layers: [{ name: "fin", ops: ["dot A 3 2"] }] });
  assert.equal((await call("export", { ...lake, protect: false })).data[0].reviewed, true);
  await call("animate", { ...scene, animation: "lake", frames: 3, ms: 110 });
  await call("export", lake, true);
  assert.equal((await call("export", { ...lake, requireReview: false })).data[0].reviewed, false);
  const rain = { id: "rain", kind: "rain", seed: 491 };
  await call("effects", { project: "pond", animation: "lake", effects: [rain] });
  await call("export", lake, true);
  const drop = { id: "drop", kind: "splash", start: 1, end: 2, at: [4, 7] };
  const wet = await call("effects", { project: "pond", animation: "lake", effects: [drop] });
  assert.equal(wet.data.effects.length, 2);
  assert.equal(wet.data.effects[1].startMs, 110);
  await call("effects", { project: "pond", animation: "lake", effects: [{ ...drop, start: 4 }] }, true);
  await call("effects", { project: "pond", animation: "lake", effects: [rain, rain] }, true);
  await call("effects", { project: "pond", animation: "lake", remove: ["missing"] }, true);
  const atZero = await call("inspect", { project: "pond", animation: "lake", frame: 0 });
  assert.deepEqual(atZero.data.timeline.effects, [rain]);
  await call("effects", { project: "pond", animation: "lake", remove: ["rain"] });
  await call("undo", scene);
  assert.equal(
    (await call("inspect", { project: "pond", animation: "lake" })).data.timeline.effects.length,
    2,
  );
  await call("effects", { project: "pond", animation: "lake", replace: true });
  await call("effects", { project: "pet", animation: "long", effects: [{ ...drop, start: 33, end: 33 }] });
  assert.ok((await call("review", { project: "pet", animation: "long" })).data.previewFrames.includes(33));
  await call("preview", { ...scene, animation: "lake", region: [0, 0, 3, 3] });
  await call("analyze", lake);
  await call("export", lake, true);
  await call("inspect", { project: "../outside" }, true);
  await call("create_project", {
    project: "funke",
    width: 16,
    height: 16,
    palette: { G: "E7A949", W: "FFF9B2" },
    layers: [{ name: "glanz", pivot: [7, 7], ops: ["grid 5 5 ..G../.GGG./GGWGG/.GGG./..G.."] }],
  });
  await call("animate", {
    project: "funke",
    animation: "schweben",
    durations: [120, 100, 160, 100],
    tracks: {
      glanz: [
        [0, 0],
        [1, -1],
        [1, -2],
        [0, -1],
      ],
    },
    layerCels: { glanz: { "2": ["dot W 7 6 6 7 8 7 7 8"] } },
  });
  const sample = await call("analyze", { project: "funke", animation: "schweben" });
  assert.equal(sample.data.frames, 4);
  assert.deepEqual(sample.data.clipped, []);
  await call("draw", { project: "funke", layers: [{ name: "arm", ops: [] }] });
  await call("rig", {
    project: "funke",
    rest: { arm: [9, 10] },
    limbs: {
      arm: {
        kind: "arm",
        parent: "glanz",
        root: [7, 7],
        upper: 3,
        lower: 3,
        bend: "left",
        width: 3,
        colors: "GGWW",
      },
    },
  });
  const task = { project: "funke", animation: "reach" };
  assert.deepEqual(
    (await call("inspect", { project: "funke", frame: 0 })).data.timeline.joints.arm.end,
    [9, 10],
  );
  await call("animate", {
    ...task,
    frames: 2,
    targets: {
      arm: [
        [10, 10],
        [14, 7],
      ],
    },
  });
  assert.deepEqual((await call("analyze", task)).data.motion.limbs.arm.unreachable, [1]);
  const choice = await call("balance_arms", task);
  assert.equal(choice.data.saved, false);
  assert.equal(choice.data.variants.length, 2);
  assert.equal(choice.image.type, "image");
  await call("balance_arms", { ...task, arms: ["missing"] }, true);
  assert.deepEqual((await call("inspect", { ...task, frame: 1 })).data.timeline.joints.arm.end, [13, 7]);
  assert.equal((await call("preview", { ...task, skeleton: true })).image.type, "image");
  const polish = { project: "funke", animation: "polish" };
  await call("animate", {
    ...polish,
    frames: 7,
    keys: { ik3: { arm: [9, 10, 11, 14, 11, 10, 9].map((x, i) => [i, x, 7, 0]) } },
  });
  const first = (await call("review", polish)).data;
  assert.equal(first.motion.optimization.tool, "optimize_motion");
  const trial = await call("optimize_motion", {
    ...polish,
    limbs: ["arm"],
    maxCandidates: 100,
    previewOnly: true,
  });
  assert.equal(trial.image.type, "image");
  assert.ok(trial.data.recommended);
  assert.equal(trial.data.saved, false);
  assert.equal(trial.data.sheets.length, (1 + trial.data.variants.length) * 3);
  assert.deepEqual(
    trial.data.paths[0].map((q: { point: string }) => q.point),
    ["joint", "end"],
  );
  assert.ok(trial.data.problemFrames.includes(3));
  assert.deepEqual((await call("analyze", polish)).data.motion, first.motion);
  const saved = (await call("optimize_motion", { ...polish, apply: trial.data.recommended })).data;
  assert.equal(saved.saved, true);
  assert.equal(saved.comparison.timingChanges, 0);
  assert.equal(saved.comparison.changedPixels, trial.data.variants[0].changedPixels);
  assert.deepEqual(
    saved.comparison.changes.map((q: { frame: number }) => q.frame),
    trial.data.variants[0].changedFrames,
  );
  await call("export", { project: "funke", animations: ["polish"] }, true);
  await call("review", polish);
  await call("export", { project: "funke", animations: ["polish"], protect: false });
  await call("optimize_motion", { ...polish, apply: trial.data.recommended }, true);
  const history = await call("optimize_motion", { ...polish, history: true });
  assert.equal(history.data.versions.length, 2);
  await call("optimize_motion", { ...polish, restore: saved.versions.original });
  assert.deepEqual((await call("analyze", polish)).data.motion, first.motion);
  await call("create_project", {
    project: "bote",
    width: 32,
    height: 32,
    palette: { A: "241834", B: "415093", C: "f59845", D: "ffe647" },
    layers: [
      { name: "rumpf", ops: ["box B 10 5 7 12"] },
      { name: "bein", ops: [] },
    ],
  });
  const leg = {
    parent: "rumpf",
    kind: "leg",
    root: [13, 15],
    upper: 6,
    lower: 6,
    bend: "right",
    width: 3,
    colors: "ABCD",
    tip: ".AAA./ABCCD/AAAAA",
  };
  await call("rig", { project: "bote", limbs: { bein: leg }, rest: { bein: [13, 26] } });
  await call("animate", {
    project: "bote",
    animation: "schritt",
    frames: 4,
    ms: 100,
    targets: {
      bein: [
        [15, 26],
        [13, 26],
        [11, 24],
        [13, 23],
      ],
    },
    ground: { y: 27, advanceX: 2 },
  });
  const step = (await call("analyze", { project: "bote", animation: "schritt" })).data.motion;
  assert.deepEqual(step.limbs.bein.contacts, [0, 1]);
  assert.deepEqual(step.limbs.bein.slip, []);
  assert.deepEqual(step.limbs.bein.detached, []);
  assert.deepEqual(step.airborne, [2, 3]);
  const ref = { project: "bote", animation: "schritt" };
  const compressed = (await call("compress", ref)).data;
  assert.equal(compressed.counts.original, 4);
  assert.equal(compressed.comparison.identical, true);
  assert.equal((await call("compare", ref)).data.identical, true);
  await call("animate", { ...ref, durations: [100, 110, 100, 100], cels: { "2": ["dot A 0 0"] } });
  const delta = (await call("compare", { ...ref, revisionsBack: 2 })).data;
  assert.equal(delta.firstDifference, 1);
  assert.equal(delta.changedPixels, 1);
  assert.deepEqual(delta.changes, [
    { frame: 1, pixels: 0, timing: [100, 110] },
    { frame: 2, pixels: 1 },
  ]);
  await call("undo", { project: "bote" });
  assert.equal((await call("compare", ref)).data.identical, true);
  await call("compare", { ...ref, revisionsBack: 20 }, true);
  await call("save_pose", { ...ref, frame: 1, pose: "stand" });
  await call("animate", {
    project: "bote",
    animation: "rest",
    poses: [{ frame: 0, pose: "stand" }],
    frames: 2,
  });
  await call("retarget", {
    project: "bote",
    sourceProject: "bote",
    sourceAnimation: "rest",
    animation: "copy",
  });
  assert.deepEqual(
    (await call("inspect", { project: "bote", animation: "copy", frame: 0 })).data.timeline.joints.bein.end,
    [13, 26],
  );
  await call("draw", { project: "bote", layers: [{ name: "hinten", ops: [] }] });
  await call("rig", {
    project: "bote",
    limbs: { hinten: leg },
    bones: { hips: { pivot: [13, 15] }, body: { pivot: [13, 15], layers: ["rumpf"], parent: "hips" } },
  });
  await call("gait", {
    project: "bote",
    animation: "gehen",
    action: "walk",
    root: "hips",
    legs: ["bein", "hinten"],
    advanceX: 1,
    groundY: 27,
  });
  const walk = await call("analyze", { project: "bote", animation: "gehen" });
  assert.deepEqual(walk.data.motion.airborne, []);
  assert.deepEqual(walk.data.motion.limbs.hinten.lockMiss, []);
  assert.deepEqual(
    (await call("inspect", { project: "bote", animation: "gehen", frame: 0 })).data.timeline.bones.body
      .origin,
    [13, 15],
  );
  await call("gait", {
    project: "bote",
    animation: "shortstep",
    action: "walk",
    root: "hips",
    legs: ["bein", "hinten"],
    groundY: 27,
    advanceX: 1.5,
    durationMs: 950,
    frames: 12,
  });
  const stepsReport = (await call("analyze", { project: "bote", animation: "shortstep" })).data.motion;
  for (const leg of Object.values(stepsReport.limbs) as { slip: number[]; lockMiss: number[] }[]) {
    assert.deepEqual(leg.slip, []);
    assert.deepEqual(leg.lockMiss, []);
  }
  const final = { project: "bote", animations: ["gehen", "shortstep"] };
  const both = await call("review", final);
  assert.deepEqual(both.data.gehen.images, ["normal", "skeleton"]);
  const batchResult = await call("export", final);
  assert.equal(batchResult.data.length, 2);
  assert.ok(batchResult.data.every((c: { reviewed: boolean }) => c.reviewed));
  const joined = await call("transition", {
    project: "bote",
    animation: "tempo",
    from: "gehen",
    to: "shortstep",
    frames: 4,
    ms: 60,
  });
  assert.equal(joined.data.transition.frames, 32);
  const tempo = { project: "bote", animations: ["tempo"] };
  const checked = await call("review", tempo);
  assert.equal(checked.data.tempo.frames, 32);
  assert.equal((await call("export", tempo)).data[0].frames, 32);
  await call("transition", { project: "bote", animation: "tempo", from: "gehen", to: "unknown" }, true);
  const many = ["base", "schritt", "rest", "copy", "gehen", "shortstep"];
  const compared = await call("compare", { project: "bote", animations: many, referenceProject: "bote" });
  assert.ok(many.every((k) => compared.data[k].identical));
  await call(
    "compose_scene",
    {
      ...scene,
      animation: "invalid",
      actors: [{ ...sprite, animation: "swim", x: 0, y: 0, plantFeet: true }],
      frames: 3,
    },
    true,
  );
  assert.equal((await call("inspect", scene)).data.clips.invalid, undefined);
  const staged = { project: "bote", animation: "keys" };
  const main = ["start", "down", "pass", "lift"].map((pose, i) => ({ frame: i * 3, pose }));
  const sourcePose = { project: "bote", animation: "gehen" };
  await call("save_pose", { ...sourcePose, poses: [...main, { pose: "invalid", frame: 99 }] }, true);
  assert.equal((await call("inspect", sourcePose)).data.library.start, undefined);
  await call("save_pose", { ...sourcePose, poses: [main[0], main[0]], replace: true }, true);
  await call("save_pose", { ...sourcePose, poses: [...main, { pose: "between", frame: 2 }] });
  const block = await call("pose_plan", { ...staged, stage: "block", main, frames: 12 });
  assert.equal(block.image.type, "image");
  assert.deepEqual(block.data.main, main);
  await call(
    "pose_plan",
    { ...staged, stage: "breakdown", breakdowns: [{ frame: 3, pose: "between" }] },
    true,
  );
  await call("pose_plan", { ...staged, stage: "breakdown", breakdowns: [{ frame: 2, pose: "between" }] });
  const filled = await call("pose_plan", { ...staged, stage: "tween" });
  assert.equal(filled.data.stage, "tween");
  assert.equal((await call("pose_plan", { ...staged, stage: "preview" })).data.breakdowns.length, 1);
  await call("animate", {
    ...staged,
    keys: {
      curves: {
        ik: {
          bein: [
            {
              frame: 0,
              via: [
                [14, 23],
                [16, 23],
              ],
              ease: [0.5, 0, 1, 1],
            },
          ],
        },
      },
    },
    layerCels: { bein: { "1": ["dot A 14 22"] } },
  });
  const trail = await call("motion_trails", {
    ...staged,
    limbs: ["bein"],
    points: ["joint", "end"],
    space: "torso",
    torso: "body",
  });
  assert.equal(trail.image.type, "image");
  assert.equal(trail.data.trails[0].xy.length, 12);
  await call("export", { project: "bote", animations: ["keys"] }, true);
  await call("review", staged);
  const clip = (await call("export", { project: "bote", animations: ["keys"] })).data[0];
  assert.ok(clip.reviewed);
  const poseTest = { project: "pet", animation: "long" };
  await call("drawings", {
    project: "pet",
    define: { eye: { width: 1, height: 1, ops: ["dot A 0 0"] } },
    place: [{ id: "blink", layer: "fin", drawing: ["eye", false], animation: "long", at: [7, 7] }],
  });
  await call("drawings", { project: "pet", drop: ["eye"] }, true);
  const detached = await call("drawings", { project: "pet", detach: ["blink"], drop: ["eye"] });
  assert.equal(detached.data.detached.blink[0], "blink_copy1");
  await call("action", {
    ...poseTest,
    contact: 12,
    follow: 14,
    recovery: 18,
    cue: "land",
    deform: [{ layer: "fin", strength: 12 }],
  });
  assert.equal((await call("inspect", poseTest)).data.timeline.action.contact, 12);
  assert.ok((await call("review", poseTest)).data.previewFrames.includes(12));
  const detail = await call("pixel_checks", {
    ...poseTest,
    details: [{ name: "eye", layer: "fin", at: [7, 7] }],
  });
  assert.equal(detail.data.details[0].name, "eye");
  const addScarf = { project: "bote", bones: { scarf: { pivot: [10, 14], parent: "body" } } };
  // Even an unpainted new bone changes the exported skeleton overlay.
  assert.match((await call("rig", addScarf, true)).data, /Protected clip bote/);
  await call("protection", {
    project: "bote",
    action: "unlock",
    animations: ["gehen", "shortstep", "tempo", "keys"],
  });
  await call("rig", addScarf);
  const followThrough = { project: "bote", animation: "gehen", chain: ["scarf"] };
  assert.equal((await call("secondary_motion", { ...followThrough, previewOnly: true })).data.saved, false);
  assert.ok(!(await call("inspect", { project: "bote", animation: "gehen" })).data.timeline.keys.bones.scarf);
  assert.equal((await call("secondary_motion", followThrough)).data.saved, true);
  assert.equal(
    (await call("inspect", { project: "bote", animation: "gehen" })).data.timeline.keys.bones.scarf.length,
    12,
  );
  await call("model_sheet", {
    project: "pet",
    sheet: "turn",
    views: [
      { direction: "left", animation: "swim" },
      { direction: "right", animation: "swim", flip: true },
    ],
  });
  const viewed = await call("model_sheet", {
    project: "pet",
    sheet: "turn",
    phases: [0, 0.5],
    exportSheet: true,
  });
  assert.equal(viewed.image.type, "image");
  assert.equal(viewed.data.rows.length, 2);
  assert.ok(existsSync(join(viewed.data.path, "model.png")));
  await call("draw", { project: "pet", layers: [{ name: "fin", ops: [] }], palette: { B: "fef032" } });
  await call("lighting", {
    project: "pet",
    materials: { skin: { ramp: "AB", layers: ["fin"] } },
    animation: "swim",
    lights: [{ at: [3, 3], radius: 7, steps: 1 }],
  });
  assert.equal(
    (await call("inspect", { project: "pet", animation: "swim" })).data.timeline.lights[0].steps,
    1,
  );
  await call(
    "lighting",
    { project: "pet", animation: "swim", lights: [{ effect: "lost", radius: 3, steps: 1 }] },
    true,
  );
  assert.deepEqual([...catalog], []);
  const manual = readFileSync(new URL("../../BONES.md", import.meta.url), "utf8");
  const steps = [...manual.matchAll(/`{3}json\s+([^\x60]+)`{3}/g)].map((m) => JSON.parse(m[1]));
  const actions = [
    "create_project",
    "rig",
    "gait",
    "animate",
    "save_pose",
    "save_pose",
    "animate",
    "balance_arms",
  ];
  assert.equal(steps.length, actions.length);
  for (const [i, action] of actions.entries()) await call(action, steps[i]);
  const depthDoc = readFileSync(new URL("../../DEPTH.md", import.meta.url), "utf8");
  const command = JSON.parse(/`{3}json\s+([^\x60]+)`{3}/.exec(depthDoc)![1]);
  const reach = { project: "robo", animation: "reach" };
  await call("animate", command);
  const pose3d = (await call("inspect", { ...reach, frame: 6 })).data.timeline.joints.farArm;
  assert.deepEqual(pose3d.depth.z, [-2, 1, 6]);
  assert.ok(pose3d.projection.lower < 4);
  await call("animate", { ...reach, keys: { depth: { farArm: [[12, 0, 1, 2]] } } }, true);
  await call("analyze", reach);
  for (const skeleton of [false, true])
    assert.equal((await call("preview", { ...reach, depth: true, skeleton })).image.type, "image");
  const reachExport = { project: reach.project, animations: [reach.animation] };
  const views = readFileSync(join(root, "calls.jsonl"), "utf8")
    .trim()
    .split(/\r?\n/)
    .map((s) => JSON.parse(s))
    .filter((c) => c.tool === "preview" && c.depth);
  assert.deepEqual(
    views.map((c) => c.skeleton),
    [false, true],
  );
  assert.match((await call("export", reachExport, true)).data, /preview/);
  const review = (await call("review", reach)).data;
  assert.deepEqual(review.motion.limbs.farArm.depth.end, [-2, 6]);
  assert.equal((await call("export", { ...reachExport, protect: false })).data[0].reviewed, true);
  await call("animate", { ...reach, keys: { depth: { farArm: [] } } });
  await call("export", reachExport, true);
  await call("undo", { project: "robo" });
  assert.deepEqual(
    (await call("inspect", { ...reach, frame: 6 })).data.timeline.joints.farArm.depth.z,
    [-2, 1, 6],
  );
  const follow = await call("transition", {
    project: "robo",
    animation: "folge",
    from: "walk",
    to: "point",
    frames: 4,
    ms: 70,
  });
  assert.ok(follow.data.transition.returnBlend > follow.data.transition.secondClip);
  const robot = { project: "robo", animations: ["walk", "point", "hint"] };
  for (const skeleton of [false, true])
    assert.equal((await call("preview", { ...robot, skeleton })).image.type, "image");
  const reports = (await call("analyze", robot)).data;
  for (const k of robot.animations) {
    const report = reports[k];
    assert.deepEqual(report.clipped, []);
    assert.deepEqual(report.motion.airborne, []);
    assert.deepEqual(report.motion.boneLimits, {});
    for (const limb of Object.keys(report.motion.limbs)) {
      for (const field of [
        "lockMiss",
        "slip",
        "below",
        "detached",
        "limited",
        "unreachable",
        "folded",
        "abrupt",
      ])
        assert.deepEqual(report.motion.limbs[limb][field], [], k + " " + limb + " " + field);
    }
  }
  const [, volumeRig, spatialClip] = [...depthDoc.matchAll(/`{3}json\s+([^\x60]+)`{3}/g)].map((m) =>
    JSON.parse(m[1]),
  );
  await call("rig", volumeRig);
  await call("animate", spatialClip);
  const spatial = { project: "robo", animation: "around" };
  const view = (await call("inspect", { ...spatial, frame: 8 })).data;
  assert.equal(view.timeline.volumes.length, 2);
  assert.equal(view.timeline.bones.spine.basis.length, 3);
  assert.deepEqual(view.timeline.joints.farArm.space.target, [26, 22, 7]);
  assert.equal((await call("preview", { ...spatial, depth: true, skeleton: true })).image.type, "image");
  await call("animate", { ...spatial, keys: { ik3: { farArm: [[0, 1, 2]] } } }, true);
  await call(
    "rig",
    { project: "robo", volumes: { bad: { a: [10, 10, 0], radius: 3, bone: "missing" } } },
    true,
  );
  const around = { project: "robo", animations: ["around"] };
  await call("export", around, true);
  const verified = await call("review", spatial);
  assert.ok(verified.data.motion.limbs.farArm.depth);
  assert.equal((await call("export", { ...around, protect: false })).data[0].reviewed, true);
  await call("rig", { project: "robo", volumes: {} });
  await call("export", around, true);
  await call("undo", { project: "robo" });
  assert.equal((await call("inspect", { ...spatial, frame: 0 })).data.timeline.volumes.length, 2);
});
