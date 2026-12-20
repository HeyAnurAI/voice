import { describe, expect, it } from "vitest";
import { decode, features } from "./parakeet.ts";

describe("sound as Parakeet takes it", () => {
  it("is 128 bands by one frame per 10 ms, with the last frame left out of the sound", () => {
    const f = features(new Float32Array(16_000));
    expect(f.frames).toBe(101);
    expect(f.valid).toBe(100);
    expect(f.data.length).toBe(128 * 101);
  });

  it("puts a tone in its band, only while it sounds", () => {
    // Half a second of 1 kHz, then half a second of nothing.
    const pcm = Float32Array.from({ length: 16_000 }, (_, i) =>
      i < 8000 ? Math.sin((2 * Math.PI * 1000 * i) / 16_000) * 0.5 : 0,
    );
    const f = features(pcm);
    const at = (band: number, frame: number) => f.data[band * f.frames + frame] ?? 0;
    const loudest = Array.from({ length: 128 }, (_, b) => at(b, 25)).reduce(
      (best, v, b, all) => (v > (all[best] ?? 0) ? b : best),
      0,
    );
    // 1 kHz is mel 15 of the Slaney scale's 45.25 at 8 kHz, in 129 steps: about band 42.
    expect(loudest).toBeGreaterThan(39);
    expect(loudest).toBeLessThan(45);
    expect(at(loudest, 25)).toBeGreaterThan(at(loudest, 75) + 1);
  });
});

describe("Parakeet's decode", () => {
  const BLANK = 9;

  it("moves on by the steps the model says, keeping each word-piece once", async () => {
    // Step 0 says piece 3 and skips 2; step 2 says piece 4 and skips 1; step 3 is blank.
    const said: Record<number, { token: number; skip: number }> = {
      0: { token: 3, skip: 2 },
      2: { token: 4, skip: 1 },
      3: { token: BLANK, skip: 0 },
    };
    const lasts: number[] = [];
    const ids = await decode(4, BLANK, (t, last) => {
      lasts.push(last);
      return Promise.resolve({ ...(said[t] ?? { token: BLANK, skip: 0 }), keep: () => undefined });
    });
    expect(ids).toEqual([3, 4]);
    // Each step is told the last piece said, blank before any.
    expect(lasts).toEqual([BLANK, 3, 4]);
  });

  it("stays on a step that keeps saying pieces with no skip, but never past ten", async () => {
    const ids = await decode(1, BLANK, () =>
      Promise.resolve({ token: 5, skip: 0, keep: () => undefined }),
    );
    expect(ids).toEqual(Array(10).fill(5));
  });
});
