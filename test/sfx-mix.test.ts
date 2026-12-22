import test from "node:test";
import assert from "node:assert/strict";
import { create, edit, resolve } from "../src/sfx/project.js";
import { mix } from "../src/sfx/mix.js";
import { wav } from "../src/music/audio.js";
import { farmDemo } from "../src/music/project.js";

test("FarmingGame sound follows the final cut even when the studio's music switch is off", () => {
  const social = resolve(create("d", { preset: "farminggame" }));
  assert.equal(social.durationMs, 14000);
  const hits = Object.fromEntries(social.events.map((e) => [e.kind, e.atMs]));
  assert.deepEqual(
    [hits.splash, hits.jump, hits.land, hits.fire, hits.wind, hits.coin],
    [0, 4000, 4690, 7000, 11000, 12500],
  );
  const full = resolve(create("d", { devlog: { ...farmDemo, music_style: "off", style: "classic" } }));
  assert.equal(full.durationMs, 16000);
  assert.equal(full.events.find((e) => e.kind === "splash")?.atMs, 2400);
  assert.equal(full.events.find((e) => e.kind === "jump")?.atMs, 6400);
  const long = resolve(create("d", { devlog: { style: "social", scenes: [{ id: "jump", seconds: 30 }] } }));
  assert.equal(long.events.find((e) => e.kind === "land")?.atMs, 1090);
});
test("Sound variants, edits and gain keep unrelated voices stable", () => {
  const p = create("steps", { kind: "step_stone", variants: 4, seed: 14 });
  const t = resolve(p);
  assert.equal(t.events.length, 4);
  assert.equal(new Set(t.events.map((e) => e.seed)).size, 4);
  assert.equal(t.durationMs, 4 * 230 + 3 * 150);
  const alt = edit(p, { remove: ["take2"], events: [{ kind: "coin", atMs: 100 }], mute: ["take4"] });
  const changed = resolve(alt);
  assert.deepEqual(
    changed.events.map((e) => e.id),
    ["take1", "cue1", "take3"],
  );
  assert.deepEqual(changed.events[2], t.events[2]);
  assert.equal(p.events.length, 4);
  const a = mix(p, t),
    b = mix(edit(p, { actionsDb: -6 }), t);
  assert.ok(Math.abs(a.stats.peakDbfs - b.stats.peakDbfs - 6) < 0.11);
  assert.ok(wav(a.master).equals(wav(mix(p, t).master)));
  assert.throws(() => mix(edit(p, { actionsDb: -60 }), t), /Silent/);
  assert.throws(() => create("a", { durationMs: 500, variants: 2 }));
  assert.throws(() => create("a", { clip: { project: "a", animation: "base" }, durationMs: 100 }));
  assert.throws(() => edit(p, { remove: ["wrong"] }));
  assert.throws(() => resolve(edit(p, { events: [{ kind: "hit", frame: 0 }] })));
  assert.throws(() => resolve(edit(p, { duck: [{ fromMs: 200, toMs: 0 }] })));
  assert.throws(() => resolve(edit(p, { events: [{ kind: "hit", atMs: t.durationMs }] })));
});
test("Stereo sync wraps tails, preserves the stereo field and ducking, stems sum to the mix", () => {
  const p = create("lake", {
    durationMs: 1200,
    loop: true,
    seed: 44,
    events: [{ kind: "stream" }, { kind: "splash", atMs: 1110, durationMs: 600, pan: -1, gainDb: 9 }],
  });
  const t = resolve(p),
    m = mix(p, t);
  assert.equal(m.stats.frames, 1200 * 48);
  assert.equal(m.stats.clipped, 0);
  assert.ok(m.stats.peakDbfs <= -1.3);
  assert.ok(m.actions.left.subarray(0, 4800).some((v) => v !== 0));
  assert.ok(m.actions.right.every((v) => v === 0));
  assert.ok(m.actions.left.subarray(520 * 48, 1110 * 48).every((v) => v === 0));
  for (let i = 0; i < 1200 * 48; i += 9)
    for (const ch of ["left", "right"] as const) {
      assert.ok(Math.abs(m.master[ch][i] - m.actions[ch][i] - m.ambience[ch][i]) < 1e-6);
    }
  const speech = mix(edit(p, { duck: [{ fromMs: 400, toMs: 800, db: -12 }] }), t);
  for (const i of [402, 500, 700])
    assert.ok(Math.abs(speech.master.left[i * 48] - m.master.left[i * 48] * 10 ** (-12 / 20)) < 1e-6);
  const single = edit(p, { loop: false });
  assert.equal(resolve(single).events[1].durationMs, 90);
  assert.equal(resolve(single).warnings.length, 1);
});

test("Gain trims keep live automatic cues synchronized when an artist retimes the clip", () => {
  const clip = { project: "water", animation: "loop" };
  const p = create("water", { clip });
  const auto = [{ id: "fx-clip-wave-1", kind: "ripple" as const, frame: 1 }];
  const soft = edit(p, { cueDb: { "fx-clip-wave-1": -10 } });
  const a = resolve(p, auto, [200, 800]),
    b = resolve(soft, auto, [300, 700]);
  assert.equal(b.events[0].atMs, 300);
  assert.equal(b.events[0].automatic, true);
  assert.ok(Math.abs(mix(p, a).stats.peakDbfs - mix(soft, b).stats.peakDbfs - 10) < 0.11);
});
