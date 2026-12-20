import { describe, expect, it } from "vitest";
import { TurnTiming } from "./timing.ts";

describe("where a voice turn's time went", () => {
  it("says each stage of a turn the agent answered", () => {
    const t = new TurnTiming();
    t.begin();
    t.mark("quiet", 1000);
    t.mark("ended", 1800);
    t.mark("heard", 2400);
    t.mark("asked", 2410);
    t.mark("tool", 3600);
    t.mark("text", 4900);
    t.mark("text", 9999);
    t.mark("sentence", 5200);
    expect(t.line()).toBe(null);
    t.mark("sound", 5700);
    expect(t.line()).toBe(
      "[voice] turn 4.7s: pause 0.8 · hearing 0.6 · to agent 0.0 · agent 2.8 · (step at 1.2) · (words at 2.5) · voice 0.5",
    );
  });

  it("says a turn that ran at once, and a typed one with no pause", () => {
    const t = new TurnTiming();
    t.begin();
    t.mark("ended", 0);
    t.mark("heard", 0);
    t.mark("sentence", 40);
    t.mark("sound", 400);
    expect(t.line()).toBe("[voice] turn 0.4s: hearing 0.0 · doing 0.0 · voice 0.4");
  });

  it("gives the same turn in milliseconds for the perf event, leaving out what didn't happen", () => {
    const t = new TurnTiming();
    t.begin();
    t.mark("quiet", 1000);
    t.mark("ended", 1800);
    t.mark("heard", 2400);
    t.mark("asked", 2410);
    t.mark("text", 4900);
    t.mark("sentence", 5200);
    expect(t.numbers()).toBe(null);
    t.mark("sound", 5700);
    expect(t.numbers()).toEqual({
      ms: 4700,
      asked: true,
      pause_ms: 800,
      hear_ms: 600,
      to_agent_ms: 10,
      agent_ms: 2790,
      first_words_ms: 2490,
      voice_ms: 500,
    });
    t.begin();
    t.mark("ended", 0);
    t.mark("heard", 0);
    t.mark("sentence", 40);
    t.mark("sound", 400);
    expect(t.numbers()).toEqual({ ms: 400, asked: false, hear_ms: 0, agent_ms: 40, voice_ms: 360 });
  });
});
