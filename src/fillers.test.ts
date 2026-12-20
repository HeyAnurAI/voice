import { describe, expect, it } from "vitest";
import { FILLERS, faster, fillerShown, fillerSpeed, nextFiller } from "./fillers.ts";

describe("what Anur says while an answer takes a moment", () => {
  it("never says the same one twice running", () => {
    let last: number | null = null;
    for (let n = 0; n < 200; n++) {
      const next = nextFiller(last);
      expect(next).not.toBe(last);
      expect(FILLERS[next]).toBeDefined();
      last = next;
    }
  });

  it("gets to every one of them", () => {
    const said = new Set<number>();
    for (let n = 0; n < FILLERS.length; n++)
      said.add(nextFiller(null, FILLERS.length, () => n / FILLERS.length));
    expect(said.size).toBe(FILLERS.length);
    // The last of the others, however close to 1 the pick is.
    expect(nextFiller(0, 4, () => 0.9999)).toBe(3);
  });

  it("shows its words in the bar without the full stop", () => {
    expect(fillerShown("One sec.")).toBe("One sec");
    expect(fillerShown("Checking.")).toBe("Checking");
  });

  it("says nothing that is heard as yes", () => {
    for (const f of FILLERS) expect(f).not.toMatch(/uh-huh|mm-hm|^yes|^okay/i);
  });

  it('says "Hmm" quicker, at the same pitch', () => {
    expect(fillerSpeed("Hmm.")).toBeGreaterThan(1);
    expect(fillerSpeed("One sec.")).toBe(1);
    const tone = Float32Array.from({ length: 16_000 }, (_, i) =>
      Math.sin((2 * Math.PI * 200 * i) / 16_000),
    );
    const quick = faster(tone, 1.35, 16_000);
    expect(quick.length).toBe(Math.round(16_000 / 1.35));
    // 200 Hz still: it crosses upwards 200 times a second.
    const rises = quick.filter((v, i) => i > 0 && v >= 0 && (quick[i - 1] ?? 0) < 0).length;
    expect(rises / (quick.length / 16_000)).toBeCloseTo(200, -1);
  });
});
