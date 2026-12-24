import test from "node:test";
import assert from "node:assert/strict";
import { sailTrack } from "../bench/regatta.js";

// Independent signal fixtures. The two 4x3 patches travel two pixels per frame.
function race() {
  return Array.from({ length: 30 }, (_, i) => {
    const data = Buffer.alloc(96 * 48 * 4);
    for (let j = 0; j < 12; j++) {
      const offset = (j % 4) + 96 * Math.floor(j / 4);
      data.writeUInt32BE(0xff4040ff, (96 * 9 + 14 + i * 2 + offset) * 4);
      data.writeUInt32BE(0x4090ffff, (96 * 31 + 79 - i * 2 + offset) * 4);
    }
    return { data, width: 96, height: 48 };
  });
}

test("Regatta judge accepts both lanes and rejects a single hidden pixel or a lane violation", () => {
  const frames = race();
  for (const lane of ["red", "blue"] as const) {
    const result = sailTrack(frames, lane);
    assert.ok(result.visible && result.crossing && result.uniform);
  }
  frames[17].data[(96 * 9 + 48) * 4 + 3] = 0;
  assert.equal(sailTrack(frames, "red").visible, false);
  assert.equal(sailTrack(frames, "blue").visible, true);
  frames[8].data.writeUInt32BE(0x4090ffff, 0);
  assert.equal(sailTrack(frames, "blue").visible, false);
});

test("Regatta judge rejects resets, pauses and wrong directions even with plausible stills", () => {
  const frames = race();
  assert.equal(sailTrack([...frames].reverse(), "red").crossing, false);
  assert.equal(sailTrack([...frames].reverse(), "blue").crossing, false);
  for (const replacement of [0, 12, 14, 21]) {
    const broken = frames.slice();
    broken[13] = frames[replacement];
    const result = sailTrack(broken, "red");
    assert.ok(result.visible && result.crossing);
    assert.equal(result.uniform, false);
  }
});
