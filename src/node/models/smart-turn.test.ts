import { describe, expect, it } from "vitest";
import { turnFeatures } from "./smart-turn.ts";

const RATE = 16_000;
const sine = (hz: number, seconds: number) =>
  Float32Array.from(
    { length: seconds * RATE },
    (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / RATE),
  );
/** The band loudest over the last frames, and the picture's value there. */
function loudest(f: Float32Array, frame = 799): number {
  let best = 0;
  for (let b = 1; b < 80; b++)
    if ((f[b * 800 + frame] ?? 0) > (f[best * 800 + frame] ?? 0)) best = b;
  return best;
}

describe("the turn as Smart Turn hears it", () => {
  it("is 80 bands by 800 frames of eight seconds, the end of the turn last", () => {
    const f = turnFeatures(sine(440, 1));
    expect(f.length).toBe(80 * 800);
    // A second of tone sits at the end; the seven before it are silence, at the floor.
    expect(f[loudest(f) * 800 + 799]).toBeGreaterThan(f[loudest(f) * 800 + 100] ?? 0);
    expect(new Set(Array.from({ length: 80 }, (_, b) => f[b * 800 + 100])).size).toBe(1);
  });

  it("puts a low tone in a low band and a high one in a high band, as Whisper's scale does", () => {
    // Slaney's scale: even to 1 kHz, then by ratio. 440 Hz falls in band 11 of 80, 4 kHz in 62.
    expect(loudest(turnFeatures(sine(440, 2)))).toBe(11);
    expect(loudest(turnFeatures(sine(4000, 2)))).toBe(62);
  });

  it("hears only the last eight seconds of a longer turn", () => {
    const long = new Float32Array(10 * RATE);
    long.set(sine(4000, 2));
    long.set(sine(440, 8), 2 * RATE);
    const f = turnFeatures(long);
    expect(loudest(f, 10)).toBe(loudest(turnFeatures(sine(440, 2))));
  });
});
