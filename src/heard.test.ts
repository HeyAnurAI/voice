import { describe, expect, it } from "vitest";
import { Heard } from "./heard.ts";

const frames = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i * 32);

describe("what the voice detector has said", () => {
  it("takes a stretch of voice as someone beginning, and a click as nothing", () => {
    const h = new Heard();
    h.add(frames(1000, 4), [0, 0.9, 0, 0], 1130);
    expect(h.begun(1130)).toBe(false);
    h.add(frames(1128, 4), [0.9, 0.9, 0.9, 0.9], 1260);
    expect(h.begun(1260)).toBe(true);
  });

  it("goes by when the sound was captured, so a late answer is not a voice now", () => {
    const h = new Heard();
    h.add(frames(1000, 4), [0.9, 0.9, 0.9, 0.9], 2200);
    expect(h.voiceWithin(2200, 300)).toBe(false);
    expect(h.begun(2200)).toBe(false);
    expect(h.answering(2200)).toBe(true);
    // When the voice was, for telling how long the quiet has been.
    expect(h.lastVoice).toBe(1096);
    expect(h.answering(3000)).toBe(false);
  });

  it("measures sound with nobody's voice in it on the judged stretch only", () => {
    const h = new Heard();
    h.add(frames(1000, 4), [0.9, 0.9, 0.9, 0.9], 1130);
    expect(h.voiceless()).toBe(0);
    h.add(frames(1128, 30), Array<number>(30).fill(0.02), 2100);
    expect(h.voiceless()).toBeGreaterThan(900);
  });

  it("doesn't take answers from before a turn as silence in it", () => {
    const h = new Heard();
    // Quiet was judged up to 1000; then the answers stopped coming, and a turn began at 1500.
    h.add(frames(0, 32), Array<number>(32).fill(0.02), 1000);
    expect(h.voiceless(1500)).toBeLessThan(0);
    expect(h.voiceless()).toBeGreaterThan(900);
  });
});
