import { parts, RATE, type Score, type Voice } from "./project.js";
import type { Composition } from "./score.js";

// General MIDI is an editable approximation of the instrumentation.
// The WAV contains the recorded instruments, automation and effect tails.
const instruments: Partial<Record<Voice, [number, number]>> = {
  piano: [0, 0],
  harp: [1, 46],
  strumstick: [2, 24],
  marimba: [3, 12],
  bell: [4, 10],
  ocarina: [5, 79],
  pad: [6, 89],
  bass: [7, 32],
  pulse: [8, 80],
  triangle: [10, 81],
};
const percussion: Partial<Record<Voice, number>> = { kick: 36, cajon: 37, shaker: 82, snare: 38 };
const division = 960;
type Event = { tick: number; bytes: number[] };
function variable(n: number) {
  const result = [n & 127];
  while ((n >>= 7)) result.unshift((n & 127) | 128);
  return result;
}
function meta(type: number, text: string) {
  const bytes = Buffer.from(text, "utf8");
  return [255, type, ...variable(bytes.length), ...bytes];
}
function track(events: Event[], end: number) {
  let last = 0;
  const bytes: number[] = [];
  for (const e of events.sort((a, b) => a.tick - b.tick)) {
    bytes.push(...variable(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  bytes.push(...variable(end - last), 255, 47, 0);
  const hdr = Buffer.alloc(8);
  hdr.write("MTrk");
  hdr.writeUInt32BE(bytes.length, 4);
  return Buffer.concat([hdr, Buffer.from(bytes)]);
}
export function midi(p: Score, c: Composition) {
  const us = Math.round(60000000 / p.bpm);
  const ticks = (samples: number) => Math.round((samples * division * 1e6) / (RATE * us));
  const end = ticks(p.durationMs * 48);
  const map: Event[] = [
    { tick: 0, bytes: meta(3, p.title) },
    { tick: 0, bytes: [255, 81, 3, us >>> 16, (us >>> 8) & 255, us & 255] },
    { tick: 0, bytes: [255, 88, 4, 4, 2, 24, 8] },
    ...p.cues.map((c) => ({ tick: ticks(c.atMs * 48), bytes: meta(6, c.label || c.kind) })),
  ];
  const header = Buffer.alloc(14);
  header.write("MThd");
  header.writeUInt32BE(6, 4);
  header.writeUInt16BE(1, 8);
  header.writeUInt16BE(parts.length + 1, 10);
  header.writeUInt16BE(division, 12);
  const buffers = [header, track(map, end)];
  for (const part of parts) {
    const events: Event[] = [{ tick: 0, bytes: meta(3, part) }];
    const assigned = new Set<number>(),
      active = new Map<number, Event>();
    for (const n of c.notes) {
      if (n.part !== part) continue;
      const [ch, program] = instruments[n.voice] ?? [9, 0];
      if (ch !== 9 && !assigned.has(ch)) {
        events.push({ tick: 0, bytes: [192 + ch, program] });
        assigned.add(ch);
      }
      const key = percussion[n.voice] ?? n.midi;
      const start = Math.min(end - 1, ticks(n.start)),
        stop = Math.min(end, Math.max(start + 1, ticks(n.start + n.length)));
      const prior = active.get(128 * ch + key);
      if (prior && prior.tick > start) prior.tick = start;
      const off = { tick: stop, bytes: [128 + ch, key, 0] };
      events.push(
        { tick: start, bytes: [144 + ch, key, Math.max(1, Math.min(127, Math.round(n.velocity * 127)))] },
        off,
      );
      active.set(128 * ch + key, off);
    }
    buffers.push(track(events, end));
  }
  return Buffer.concat(buffers);
}
