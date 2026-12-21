import { afterEach, describe, expect, inject, it } from "vitest";
import { commands } from "vitest/browser";
import type { Engine } from "./types.ts";
import { remoteEngine, type EngineCall } from "./remote.ts";
import { TestConversation } from "./testing.ts";

declare module "vitest" {
  interface ProvidedContext {
    /** Whether the real models are on this computer. */
    models: boolean;
  }
}

const speech = (name: string) => `/test/fixtures/speech/${name}.wav`;

/** A WAV of quiet, as the fake engine's replies. */
function quiet(seconds: number): ArrayBuffer {
  const n = Math.round(16_000 * seconds);
  const wav = new DataView(new ArrayBuffer(44 + n * 2));
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) wav.setUint8(at + i, s.charCodeAt(i));
  };
  text(0, "RIFF");
  wav.setUint32(4, 36 + n * 2, true);
  text(8, "WAVEfmt ");
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, 16_000, true);
  wav.setUint32(28, 32_000, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  text(36, "data");
  wav.setUint32(40, n * 2, true);
  return wav.buffer;
}

/**
 * An engine that hears by how long the voice goes on: a long stretch is the question, a short one
 * `short` ("stop", "never mind"). Its replies are `replySeconds` of quiet.
 */
function fakeEngine(short: string, replySeconds = 0.2): Engine {
  return {
    hear: (pcm) => {
      // From the first loud moment to the last: how long the voice in it went on.
      const loud = pcm.findIndex((x) => Math.abs(x) > 1000);
      const s = loud < 0 ? 0 : (pcm.findLastIndex((x) => Math.abs(x) > 1000) - loud) / 16_000;
      return Promise.resolve(s > 0.6 ? "what are the risks here" : s > 0.1 ? short : "");
    },
    speak: () => Promise.resolve(quiet(replySeconds)),
  };
}

let open: TestConversation | null = null;
afterEach(async () => {
  await open?.stop();
  open = null;
});

describe("a voice flow under test", () => {
  it("says a recording to the conversation, and gives the turn and its reply", async () => {
    const asked: string[] = [];
    open = await TestConversation.start({
      engine: fakeEngine("stop"),
      agent: (line) => {
        asked.push(line);
        return "Two risks. Both are small.";
      },
      fillers: false,
    });
    const turn = await open.say(speech("what-are-the-risks-here"));
    expect(turn).toMatchObject({
      heard: "what are the risks here",
      asked: true,
      said: ["Two risks.", "Both are small."],
      interrupted: false,
    });
    expect(turn?.numbers?.pauseMs).toBeGreaterThan(0);
    expect(asked).toEqual(["what are the risks here"]);
    const kinds = open.timeline.map((e) => e.kind);
    expect(kinds.indexOf("heard")).toBeLessThan(kinds.indexOf("asked"));
    expect(kinds.indexOf("asked")).toBeLessThan(kinds.indexOf("speaking"));
    // Each event as the conversation gave it: a turn's own ms is its time, not the timeline's.
    const sound = open.timeline.find((e) => e.kind === "turn");
    expect(sound && "pauseMs" in sound ? sound.ms : null).toBe(turn?.numbers?.ms);
    expect(sound?.sinceStartMs).toBeGreaterThan(turn?.at ?? 0);
  }, 30_000);

  it("gives nothing for silence, and a command without asking the agent", async () => {
    let asked = 0;
    open = await TestConversation.start({
      engine: fakeEngine("never mind"),
      agent: () => {
        asked++;
        return "No.";
      },
      fillers: false,
    });
    expect(await open.say(quiet(1), { quietMs: 2000 })).toBeNull();
    const turn = await open.say(speech("never-mind"));
    expect(turn).toMatchObject({ heard: "never mind", command: "quiet", asked: false, said: [] });
    expect(asked).toBe(0);
  }, 30_000);

  it("talks over a reply, and sees it stopped", async () => {
    open = await TestConversation.start({
      engine: fakeEngine("stop", 4),
      agent: () => "A long answer that goes on.",
      fillers: false,
    });
    const reply = open.say(speech("what-are-the-risks-here"));
    await open.next("speaking");
    await open.play(speech("stop"), { delay: 500 });
    const turn = await reply;
    expect(turn?.interrupted).toBe(true);
  }, 30_000);
});

// The real hearing and turn-taking: where the models are on this computer (vitest.browser.config.ts).
describe.runIf(inject("models"))("a voice flow on the real models", () => {
  const engine = remoteEngine(((name: string, args: unknown) =>
    (commands as unknown as Record<string, (n: string, a: unknown) => Promise<unknown>>).voice?.(
      name,
      args,
    )) as EngineCall);

  it("hears a question as one turn and answers it", async () => {
    open = await TestConversation.start({ engine, agent: () => "Two.", fillers: false });
    const turn = await open.say(speech("what-are-the-risks-here"));
    expect(turn?.heard.toLowerCase()).toContain("risks");
    expect(turn?.asked).toBe(true);
  }, 60_000);

  it("stops at 'never mind', without the agent", async () => {
    open = await TestConversation.start({ engine, agent: () => "Two.", fillers: false });
    const turn = await open.say(speech("never-mind"));
    expect(turn).toMatchObject({ command: "quiet", asked: false });
  }, 60_000);

  it("stops a reply for a question about what it said a while ago", async () => {
    // Every word of the question is in the reply's first sentence: only that sentence's echo
    // can't still be in the microphone by the time it is asked.
    const filler = Array.from({ length: 60 }, (_, i) => `Point ${String(i)}.`).join(" ");
    open = await TestConversation.start({
      engine,
      agent: () => `First is scope, where you ask what's in and out of the design. ${filler}`,
      fillers: false,
    });
    const reply = open.say(speech("what-are-the-risks-here"));
    await open.next("speaking");
    await open.play(speech("what-s-in-the-scope"), { delay: 7000 });
    const turn = await reply;
    expect(turn?.interrupted).toBe(true);
  }, 60_000);

  it("waits through a pause mid-thought, and hears the line as one turn", async () => {
    open = await TestConversation.start({ engine, agent: () => "Two.", fillers: false });
    await open.say(speech("tell-me-more-about-the-waitlist-email"), { quietMs: 6000 });
    expect(open.turns).toHaveLength(1);
    expect(open.turns[0]?.heard.toLowerCase()).toMatch(/wait ?list email/);
  }, 60_000);
});
