import { describe, expect, it } from "vitest";
import { spoken } from "./moonshine.ts";

describe("the sound given to the model that hears", () => {
  it("is cut to its spoken stretch, a little quiet kept at each end", () => {
    const rate = 16_000;
    const pcm = new Float32Array(rate * 4);
    // A second of quiet, a second of speech, two of quiet.
    for (let i = rate; i < rate * 2; i++) pcm[i] = Math.sin(i / 8) * 0.3;
    const cut = spoken(pcm, rate);
    expect(cut.length).toBeGreaterThan(rate);
    expect(cut.length).toBeLessThan(rate * 1.8);
  });

  it("is nothing when nothing was said", () => {
    expect(spoken(new Float32Array(16_000)).length).toBe(0);
  });
});
