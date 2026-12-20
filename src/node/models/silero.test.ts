import { describe, expect, it } from "vitest";
import { hasSpeech } from "../parts.ts";

describe("whether sound is a voice", () => {
  it("takes a short word as speech, and a click or a murmur as none", () => {
    expect(hasSpeech([0, 0.9, 0.9, 0.8, 0.7, 0])).toBe(true);
    expect(hasSpeech([0, 0.9, 0, 0, 0.6, 0])).toBe(false);
    expect(hasSpeech([0.1, 0.3, 0.4, 0.2, 0.3, 0.4, 0.3])).toBe(false);
  });
});
