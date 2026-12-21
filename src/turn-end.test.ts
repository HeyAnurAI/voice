import { describe, expect, it } from "vitest";
import { MID_MS, turnWait } from "./turn-end.ts";

describe("when a turn is over", () => {
  const pauseMs = 800;

  it("is a pause, longer mid-thought, where the sound can't tell", () => {
    expect(turnWait({ pauseMs, heard: "what are the risks here", sure: null })).toBe(800);
    expect(turnWait({ pauseMs, heard: "tell me more about", sure: null })).toBe(800 + MID_MS);
    // Still being asked: the pause stands until it answers.
    expect(turnWait({ pauseMs, heard: "what are the risks here" })).toBe(800);
  });

  it("is now where it sounds finished and its words are all heard", () => {
    expect(
      turnWait({ pauseMs, heard: "what are the risks here", heardAll: true, sure: 0.93 }),
    ).toBe(0);
    // Captions so far, without its last words: "tell me more about the" may still be coming.
    expect(turnWait({ pauseMs, heard: "tell me more", sure: 0.93 })).toBe(800);
    expect(turnWait({ pauseMs, heard: "tell me more about the", heardAll: true, sure: 0.93 })).toBe(
      800 + MID_MS,
    );
  });

  it("is waited on as mid-thought only where it surely sounds unfinished", () => {
    expect(turnWait({ pauseMs, heard: "can you summarize", sure: 0.03 })).toBe(800 + MID_MS);
    // A short "yes" often sounds a little unfinished: the pause decides it, as before.
    expect(turnWait({ pauseMs, heard: "yes", sure: 0.25 })).toBe(800);
  });

  it("waits on a line ending on 'about', however finished it sounds", () => {
    expect(turnWait({ pauseMs, heard: "tell me more about", sure: 0.9 })).toBe(800 + MID_MS);
    expect(turnWait({ pauseMs, heard: "zoom in", heardAll: true, sure: 0.9 })).toBe(0);
  });
});
