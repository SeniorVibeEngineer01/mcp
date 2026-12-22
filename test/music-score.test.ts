import test from "node:test";
import assert from "node:assert/strict";
import { create, change, farmDemo, parts } from "../src/music/project.js";
import { compose, frame } from "../src/music/score.js";

test("Studio social project places the CTA, capture actions and cuts at their source sample", () => {
  const score = create({
    devlog: { ...farmDemo, base: "HEAD^", brand: "FarmingGame", voice_enabled: true, music_seed: 0 },
  });
  assert.equal(score.durationMs, 14000);
  assert.equal(score.seed, 0);
  assert.equal(score.voiceover, true);
  assert.equal(score.bpm, 120);
  assert.deepEqual(
    score.cues.map((c) => [c.atMs, c.kind]),
    [
      [0, "swim"],
      [4000, "jump"],
      [7000, "camp"],
      [11000, "world"],
      [12500, "resolve"],
    ],
  );
  const music = compose(score);
  for (const time of [0, 145, 355, 4000, 4100, 4250, 4390, 4690, 7000, 11000, 12500]) {
    assert(music.hits.some((h) => h.sample === frame(time)));
    assert(music.notes.some((n) => n.part === "accents" && n.start === time * 48));
  }
  assert(!("base" in score));
  assert.deepEqual(music, compose(score));
  assert.notDeepEqual(compose(change(score, { seed: 1 })).notes, music.notes);
});
test("Devlog encode_clip trims action pre-roll only on social scenes shorter than 30 seconds", () => {
  for (const style of ["social", "classic"] as const) {
    for (const seconds of [3, 29, 30]) {
      const p = create({
        devlog: {
          style,
          scenes: [
            { id: "jump", seconds },
            { id: "swim", seconds },
          ],
        },
      });
      const { hits } = compose(p);
      const action = style === "classic" ? 2400 : seconds === 30 ? 400 : 0;
      assert.equal(hits.find((h) => h.kind === "rise")?.atMs, action);
      assert.equal(hits.find((h) => h.kind === "land")?.atMs, action + 690);
      assert.equal(hits.find((h) => h.kind === "ripple")?.atMs, action + seconds * 1000);
    }
  }
  const p = create({
    durationMs: 16000,
    settings: {
      cues: [
        { atMs: 6800, kind: "jump", actionDelayMs: 120 },
        { atMs: 10500, kind: "cut" },
      ],
    },
  });
  assert.equal(compose(p).hits.find((h) => h.kind === "rise")?.atMs, 6920);
  assert.throws(() => change(p, { cues: [{ atMs: 15900, kind: "swim", actionDelayMs: 100 }] }));
});
test("Studio classic intro, repeated shots, subtitled projects and music off are handled", () => {
  const demo = {
    ...farmDemo,
    style: undefined,
    scenes: [
      { id: "camp" as const, seconds: 4 },
      { id: "camp" as const, seconds: 3 },
    ],
  };
  const classic = create({ devlog: demo });
  assert.equal(classic.durationMs, 9000);
  assert.deepEqual(
    classic.cues.map((c) => c.atMs),
    [0, 2000, 6000],
  );
  assert.equal(
    create({ devlog: { ...farmDemo, scenes: [{ id: "jump", seconds: 3, subtitles: [[0, 1, "Hi"]] }] } }).cues
      .length,
    1,
  );
  assert.throws(() => create({ devlog: { ...demo, music_style: "off" } }), /Music is off/);
  assert.throws(() => create({ devlog: { ...demo, scenes: [{ id: "world", seconds: 2 }] } }));
  assert.throws(() => create({ preset: "farminggame", durationMs: 4000 }));
});
test("Auto tempo fits arbitrary lengths and a custom performance can replace one part", () => {
  for (const durationMs of [2000, 3000, 15171, 16000, 17000, 24000, 30000, 60000, 180000]) {
    const p = create({ durationMs, settings: { ending: "loop" } });
    const bars = (p.durationMs * p.bpm) / 240000;
    assert(Math.abs(Math.round(bars) - bars) < 1e-8);
    const c = compose(p);
    for (const n of c.notes) {
      assert(n.start >= 0 && n.start < frame(p.durationMs) && n.length > 0 && n.midi >= 0 && n.midi <= 127);
    }
    assert(!c.hits.some((h) => h.kind === "resolve"));
  }
  const p = create({ durationMs: 15000 });
  const patched = change(p, {
    overrides: { melody: [{ atMs: 4250, midi: 80, voice: "piano", lengthMs: 400 }] },
  });
  const a = compose(p),
    b = compose(patched);
  for (const part of parts.filter((k) => k !== "melody"))
    assert.deepEqual(
      a.notes.filter((n) => n.part === part),
      b.notes.filter((n) => n.part === part),
    );
  assert.deepEqual(
    b.notes.filter((n) => n.part === "melody").map((n) => n.start),
    [frame(4250)],
  );
  assert.deepEqual(compose(change(patched, { overrides: { melody: null } })), a);
  assert.throws(() => change(p, { bpm: 121, ending: "loop" }));
  assert.throws(() => change(p, { duck: [{ fromMs: 2000, toMs: 18000 }] }));
  assert.throws(() => change(p, { cues: [{ atMs: 15000, kind: "hit" }] }));
  assert.throws(() =>
    change(p, { overrides: { melody: [{ voice: "bell", midi: 60, atMs: 15001, lengthMs: 20 }] } }),
  );
});
