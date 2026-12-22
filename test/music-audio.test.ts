import test from "node:test";
import assert from "node:assert/strict";
import { create, change, parts, styles, voices } from "../src/music/project.js";
import { compose, frame } from "../src/music/score.js";
import { render, wav, waveform } from "../src/music/audio.js";
import { midi } from "../src/music/midi.js";

test("PCM audio keeps studio timing, headroom and the theme in mono for each style", () => {
  for (const style of styles) {
    const p = create({ preset: "farminggame", settings: { style } });
    const c = compose(p),
      m = render(p, c),
      bytes = wav(m);
    assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
    assert.equal(bytes.readUInt16LE(22), 2);
    assert.equal(bytes.readUInt32LE(24), 48000);
    assert.equal(bytes.readUInt16LE(34), 16);
    assert.equal(bytes.readUInt32LE(40), 672000 * 4);
    assert.equal(bytes.length, 44 + 672000 * 4);
    assert(m.stats.peakDbfs <= -1.6 && m.stats.rmsDbfs > -26);
    assert(m.stats.monoLossDb > -1);
    assert.equal(m.stats.clipped, 0);
    assert.equal(bytes.readUInt32LE(44), 0);
    assert.equal(bytes.readUInt32LE(bytes.length - 4), 0);
    const rise = c.notes
      .filter(
        (n) =>
          n.part === "accents" &&
          n.voice === (style === "chip" ? "pulse" : "harp") &&
          n.start >= frame(4000) &&
          n.start < frame(4400),
      )
      .map((n) => n.midi);
    assert.equal(rise.length, 4);
    assert(rise.every((v, i) => !i || v > rise[i - 1]));
    assert(waveform(m, 14).every((x) => x > 0));
  }
});
test("A loop keeps the release across the seam and the stems reconstruct the mix", () => {
  const p = create({
    durationMs: 4000,
    settings: {
      ending: "loop",
      bpm: 120,
      duck: [{ fromMs: 2000, toMs: 3800 }],
      cues: [{ atMs: 3913, kind: "hit" }],
    },
  });
  const c = compose(p),
    master = render(p, c),
    stems = parts.map((part) => render(p, c, { part, masterGain: master.masterGain }));
  assert(master.stats.seamDbfs < -25);
  assert(Math.abs(master.left[0]) + Math.abs(master.right[0]) > 0.00001);
  for (let i = 0; i < master.left.length; i += 7)
    for (const ch of ["left", "right"] as const) {
      const value = stems.reduce((sum, s) => sum + s[ch][i], 0);
      assert(Math.abs(value - master[ch][i]) < 0.000001);
    }
  assert(wav(master).equals(wav(render(p, compose(p)))));
  const plain = render(change(p, { duck: [] }), c);
  for (const ch of ["left", "right"] as const)
    assert(Math.abs(master[ch][140000] - plain[ch][140000] * 10 ** (-7 / 20)) < 0.000001);
});
test("Custom notes, silence protection and standard MIDI track boundaries", () => {
  const p = create({
    durationMs: 3401,
    settings: {
      overrides: { melody: voices.map((voice, i) => ({ atMs: i * 200, lengthMs: 130, midi: 69, voice })) },
      cues: [{ atMs: 1900, kind: "hit", label: "click" }],
    },
  });
  const c = compose(p),
    m = render(p, c);
  assert.equal(m.stats.frames, 3401 * 48);
  const bytes = midi(p, c);
  assert.equal(bytes.toString("ascii", 0, 4), "MThd");
  assert.equal(bytes.readUInt16BE(10), parts.length + 1);
  assert(bytes.includes(Buffer.from("click")));
  let pos = 14;
  for (let i = 0; i <= parts.length; i++) {
    assert.equal(bytes.toString("ascii", pos, pos + 4), "MTrk");
    pos += 8 + bytes.readUInt32BE(pos + 4);
    assert.equal(bytes.toString("hex", pos - 3, pos), "ff2f00");
  }
  assert.equal(pos, bytes.length);
  const mute = change(p, { levels: { bass: -60, melody: -60, harmony: -60, drums: -60, accents: -60 } });
  assert.throws(() => render(mute, compose(mute)), /Empty mix/);
});
