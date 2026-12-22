import test from "node:test";
import assert from "node:assert/strict";
import { ambiences, defaultDuration, kinds, synth } from "../src/sfx/synth.js";
import { RATE } from "../src/music/project.js";

test("Every SFX voice has sample-accurate length, headroom and an audible mono mix", () => {
  for (const kind of kinds) {
    const ms = 137;
    const { left, right } = synth(kind, ms, 0);
    assert.equal(left.length, ms * 48);
    assert.equal(right.length, ms * 48);
    assert.ok(defaultDuration(kind) > 0);
    for (const channel of [left, right]) {
      assert.ok(channel[0] === 0 && channel.at(-1) === 0, kind);
    }
    let power = 0,
      mono = 0,
      peak = 0;
    for (let i = 0; i < left.length; i++) {
      const a = left[i],
        b = right[i];
      power += (a * a + b * b) * 0.5;
      mono += ((a + b) * 0.5) ** 2;
      peak = Math.max(peak, Math.abs(a), Math.abs(b));
    }
    assert.ok(peak > 0.1 && peak <= 0.85, kind);
    assert.ok(power / left.length > 0.0001 && mono > power * 0.5, kind);
  }
});

test("Seamless ambiences have continuous, evolving stereo without a fade to silence", () => {
  for (const kind of ambiences) {
    const { left, right } = synth(kind, 1100, 42, 0, true);
    assert.notDeepEqual(left, right);
    for (const channel of [left, right]) {
      const n = channel.length;
      assert.ok(Math.abs(channel[0] - channel[n - 1]) < 0.035, kind);
      assert.notDeepEqual(channel.subarray(0, n / 2), channel.subarray(n / 2));
      for (const boundary of [channel.subarray(0, 480), channel.subarray(n - 480)]) {
        const sum = boundary.reduce((s, v) => s + v * v, 0);
        assert.ok(sum / boundary.length > 0.00001, kind);
      }
    }
  }
});

test("The seed reproduces the performance, and pitch control moves a bell one octave", () => {
  const step = synth("step_grass", 330, 92);
  assert.deepEqual(step, synth("step_grass", 330, 92));
  assert.notDeepEqual(step, synth("step_grass", 330, 93));
  // Measure only the first struck note before the higher chime joins it.
  function amplitude(samples: Float32Array, hz: number) {
    let sine = 0,
      cosine = 0;
    for (let i = 200; i < 3300; i++) {
      const angle = (2 * Math.PI * hz * i) / RATE;
      sine += samples[i] * Math.sin(angle);
      cosine += samples[i] * Math.cos(angle);
    }
    return Math.hypot(sine, cosine);
  }
  const normal = synth("coin", 630, 13).left;
  const high = synth("coin", 630, 13, 12).left;
  assert.equal(normal.length, high.length);
  assert.ok(amplitude(normal, 987.77) > amplitude(normal, 1975.54) * 2);
  assert.ok(amplitude(high, 1975.54) > amplitude(high, 987.77) * 5);
});

test("Tiny cue tails render and invalid synthesis inputs fail before allocating audio", () => {
  for (const ms of [0, 1.5, 180001, Infinity]) assert.throws(() => synth("fire", ms, 0), /duration/);
  for (const pitch of [25, NaN]) assert.throws(() => synth("stream", 750, 7, pitch), /pitch/);
  assert.throws(() => synth("wind", 750, NaN), /seed/);
  const tiny = synth("splash", 1, 1, -24);
  assert.equal(tiny.left.length, 48);
  assert.ok(tiny.left.some((sample) => sample !== 0));
});
