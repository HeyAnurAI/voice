import { describe, expect, it } from "vitest";
import { heard, lastLoud, lastSpeech, median, place, replyStart } from "./heard-measure.ts";

const RATE = 16000;
const s = (seconds: number) => Math.round(seconds * RATE);

/** Noise that repeats for a seed: a voice's stand-in, loud enough to be speech. */
function noise(seconds: number, seed: number, level = 0.2): Float32Array {
  let x = seed;
  return Float32Array.from({ length: s(seconds) }, () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return (x / 2147483648 - 0.5) * 2 * level;
  });
}

/** Quiet of `seconds`, with each sound laid in at its own second. */
function sound(seconds: number, parts: [number, Float32Array][]): Float32Array {
  const out = new Float32Array(s(seconds));
  for (const [at, part] of parts) out.set(part, s(at));
  return out;
}

/** A line: a voice for 1.5 s, then 1.5 s of quiet, its end marked at 1.5 s. */
const line = sound(3, [[0, noise(1.5, 7)]]);

describe("where a line sits in a recording", () => {
  it("is found to the sample, beside a louder reply", () => {
    const recording = sound(10, [
      [2.0123, line],
      [4.2, noise(2, 11, 0.6)],
    ]);
    const found = place(recording, line, RATE, { from: s(0.5), to: s(5), headEnd: s(1.5) });
    expect(found.at).toBe(s(2.0123));
    expect(found.sure).toBeGreaterThan(0.999);
  });
});

describe("the reply's first sound", () => {
  it("is the first run of 0.6 s, not a click before it", () => {
    const x = sound(6, [
      [1, noise(0.1, 3)],
      [2.5, noise(1, 5)],
    ]);
    expect(replyStart(x, RATE, 0, x.length)).toBe(s(2.5));
  });

  it("joins sounds less than 0.3 s apart into one run", () => {
    const x = sound(6, [
      [1, noise(0.4, 3)],
      [1.6, noise(0.4, 5)],
    ]);
    expect(replyStart(x, RATE, 0, x.length)).toBe(s(1));
  });

  it("is none when nothing lasts", () => {
    const x = sound(6, [[1, noise(0.2, 3)]]);
    expect(replyStart(x, RATE, 0, x.length)).toBeNull();
  });
});

describe("where a voice ends", () => {
  it("is its last speech frame, no later than half a second after the mark", () => {
    expect(lastSpeech(line, RATE, 1.5)).toBe(s(1.5));
    // A cough a second after the mark is not the voice.
    const coughed = sound(3, [
      [0, noise(1.5, 7)],
      [2.5, noise(0.1, 9)],
    ]);
    expect(lastSpeech(coughed, RATE, 1.5)).toBe(s(1.5));
  });

  it("is the last sample at 3% of the peak, for the library's own test", () => {
    const tailed = sound(3, [
      [0, noise(1.5, 7)],
      [1.5, noise(0.5, 9, 0.001)],
    ]);
    expect(lastLoud(tailed)).toBeGreaterThan(s(1.45));
    expect(lastLoud(tailed)).toBeLessThan(s(1.5));
  });
});

describe("a turn as heard", () => {
  it("times the reply from each end of the voice, with the line taken out", () => {
    // The reply starts 0.7 s after the voice ends, while the line's own quiet is still playing.
    const recording = sound(10, [
      [2, line],
      [4.2, noise(2, 11)],
    ]);
    const turn = heard(recording, line, RATE, {
      from: s(1),
      to: s(4),
      stop: recording.length,
      markS: 1.5,
    });
    expect(turn?.sameRuleMs).toBe(700);
    expect(turn?.fromMarkMs).toBe(700);
    expect(turn?.fromLastLoudMs).toBeGreaterThanOrEqual(700);
    expect(turn?.fromLastLoudMs).toBeLessThan(710);
  });

  it("is none when no reply comes before the next line", () => {
    const recording = sound(10, [[2, line]]);
    expect(
      heard(recording, line, RATE, { from: s(1), to: s(4), stop: recording.length, markS: 1.5 }),
    ).toBeNull();
  });
});

describe("the middle value", () => {
  it("is the middle of an odd count and the mean of the two middles of an even one", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});
