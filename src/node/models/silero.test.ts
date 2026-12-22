import { describe, expect, it } from "vitest";
import { hasSpeech } from "../parts.ts";
import { clearing } from "./silero.ts";

describe("whether sound is a voice", () => {
  it("takes a short word as speech, and a click or a murmur as none", () => {
    expect(hasSpeech([0, 0.9, 0.9, 0.8, 0.7, 0])).toBe(true);
    expect(hasSpeech([0, 0.9, 0, 0, 0.6, 0])).toBe(false);
    expect(hasSpeech([0.1, 0.3, 0.4, 0.2, 0.3, 0.4, 0.3])).toBe(false);
  });
});

describe("clearing the detector's memory", () => {
  /** The frames after which it is cleared. */
  const cleared = (sure: readonly number[]) => {
    const clears = clearing();
    return sure.flatMap((p, i) => (clears(p) ? [i + 1] : []));
  };
  const frames = (n: number, p: number) => new Array<number>(n).fill(p);

  it("is each two seconds while nobody speaks", () => {
    expect(cleared(frames(200, 0.02))).toEqual([63, 126, 189]);
  });

  it("waits for the person to be quiet, however long they speak", () => {
    expect(cleared([...frames(300, 0.9), ...frames(20, 0.02)])).toEqual([307]);
  });

  it("isn't in the breath between two words", () => {
    const words = [...frames(20, 0.9), ...frames(5, 0.02)];
    expect(cleared(new Array(10).fill(words).flat())).toEqual([]);
  });
});
