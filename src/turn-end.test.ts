import { describe, expect, it } from "vitest";
import { counting, FINISHED_MS, MID_MS, NUMBER_MS, turnWait } from "./turn-end.ts";

describe("when a turn is over", () => {
  const pauseMs = 800;

  it("is a pause, longer mid-thought, where the sound can't tell", () => {
    expect(turnWait({ pauseMs, heard: "what are the risks here", sure: null })).toBe(800);
    expect(turnWait({ pauseMs, heard: "tell me more about", sure: null })).toBe(800 + MID_MS);
    // Still being asked: the pause stands until it answers.
    expect(turnWait({ pauseMs, heard: "what are the risks here" })).toBe(800);
  });

  it("is soon where it sounds finished and its words are all heard", () => {
    const finished = { heard: "what are the risks here", heardAll: true, sure: 0.93 };
    expect(turnWait({ pauseMs, ...finished })).toBe(FINISHED_MS);
    // Never past the pause, and at once where that is asked for.
    expect(turnWait({ pauseMs: 200, ...finished })).toBe(200);
    expect(turnWait({ pauseMs, ...finished, finishedMs: 0 })).toBe(0);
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

  it("is the usual pause after a short, whole answer, however unfinished it sounds", () => {
    const sure = 0.02;
    expect(turnWait({ pauseMs, heard: "No.", heardAll: true, sure })).toBe(800);
    expect(turnWait({ pauseMs: 400, heard: "Not yet.", heardAll: true, sure })).toBe(400);
    // Captions so far: more may have been said than they have.
    expect(turnWait({ pauseMs, heard: "No.", sure })).toBe(800 + MID_MS);
    // The start of a line, and a hearing that gives no marks.
    for (const heard of ["Tell me.", "Well, the", "No"])
      expect(turnWait({ pauseMs, heard, heardAll: true, sure })).toBe(800 + MID_MS);
    // It is still over soon where it sounds finished.
    expect(turnWait({ pauseMs, heard: "No.", heardAll: true, sure: 0.9 })).toBe(FINISHED_MS);
  });

  it("waits longer on a line ending on a number or a letter, whatever it sounds like", () => {
    for (const sure of [0.93, 0.25, 0.02, null, undefined])
      for (const heard of [
        "Four four seven one.",
        "It's 310-504",
        "G, O, M",
        "Twenty two thousand",
      ])
        expect(turnWait({ pauseMs, heard, heardAll: true, sure })).toBe(800 + NUMBER_MS);
    // As any other line where that is asked for.
    expect(
      turnWait({ pauseMs, heard: "Four four seven one.", heardAll: true, sure: 0.93, numberMs: 0 }),
    ).toBe(FINISHED_MS);
    // Mid-thought is still waited on longest.
    expect(turnWait({ pauseMs, heard: "five of", heardAll: true, sure: 0.93 })).toBe(800 + MID_MS);
  });

  it("takes 'one' for a number only after another", () => {
    for (const line of ["five three two zero one.", "Three, two, one,", "B one", "the $30 one"])
      expect(counting(line)).toBe(true);
    for (const line of ["Have a good one.", "I am open to either one", "the wrong one.", "One."])
      expect(counting(line)).toBe(false);
    for (const line of ["What are the risks here?", "Yes, that is correct.", "I", "plan a"])
      expect(counting(line)).toBe(false);
    const finished = { pauseMs, heardAll: true, sure: 0.93 };
    expect(turnWait({ ...finished, heard: "Have a good one." })).toBe(FINISHED_MS);
  });

  it("leaves the words out of it where a rule without them is replayed", () => {
    expect(turnWait({ pauseMs, heard: "tell me more about", sure: null, words: false })).toBe(800);
    expect(
      turnWait({ pauseMs, heard: "tell me more about", heardAll: true, sure: 0.9, words: false }),
    ).toBe(FINISHED_MS);
  });

  it("waits on a line ending on 'about', however finished it sounds", () => {
    expect(turnWait({ pauseMs, heard: "tell me more about", sure: 0.9 })).toBe(800 + MID_MS);
    expect(turnWait({ pauseMs, heard: "zoom in", heardAll: true, sure: 0.9 })).toBe(FINISHED_MS);
  });
});
