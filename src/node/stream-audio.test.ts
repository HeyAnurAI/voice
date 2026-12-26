import { describe, expect, it } from "vitest";
import { Conversation } from "../conversation.ts";
import type { ConversationEvent, Engine } from "../types.ts";
import { resampled } from "./resample.ts";
import { StreamAudio } from "./stream-audio.ts";
import { wavOf } from "./wavs.ts";

const RATE = 16_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A tone, as 16-bit: loud enough to be a voice where loudness decides. */
const tone = (ms: number, hz = 220, rate = RATE, loud = 0.3) =>
  Int16Array.from({ length: Math.round((ms / 1000) * rate) }, (_, i) =>
    Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * loud * 32767),
  );
const wav = (pcm: Int16Array, rate = RATE) => new Uint8Array(wavOf(pcm, rate)).buffer;
const peak = (pcm: ArrayLike<number>) =>
  Array.from(pcm).reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe("sound at another rate", () => {
  it("keeps what the new rate can hold, and leaves out what it can't", () => {
    const at24 = (hz: number) => Float32Array.from(tone(200, hz, 24_000), (v) => v / 32768);
    const low = resampled(at24(1000), 24_000, RATE);
    expect(low.length).toBe(3200);
    expect(peak(low.subarray(200, 3000))).toBeCloseTo(0.3, 1);
    // 10 kHz can't be held at 16 kHz: without the filter it comes back as a loud 6 kHz.
    expect(peak(resampled(at24(10_000), 24_000, RATE).subarray(200, 3000))).toBeLessThan(0.01);
  });
});

describe("sound at another rate, a piece at a time", () => {
  it("is the same as all at once, with no seams", () => {
    const all = Float32Array.from(tone(400, 700, 24_000), (v) => v / 32768);
    const parts: number[] = [];
    for (const end of [3000, 3001, 7777, all.length])
      parts.push(
        ...resampled(all.subarray(0, end), 24_000, RATE, {
          start: parts.length,
          more: end < all.length,
        }),
      );
    expect(parts).toEqual([...resampled(all, 24_000, RATE)]);
  });
});

describe("sound with no page", () => {
  it("plays a sound as it is made, waiting where the rest is late, and loses none of it", async () => {
    const sent: { at: number; pcm: Int16Array }[] = [];
    const audio = new StreamAudio({ send: (pcm) => sent.push({ at: performance.now(), pcm }) });
    await audio.open();
    const wavs = (async function* () {
      yield wav(tone(200, 220, 24_000), 24_000);
      await wait(450);
      yield wav(tone(200, 220, 24_000), 24_000);
    })();
    const clip = await audio.clipStream(wavs, { ms: 1000 });
    if (!clip) throw new Error("no clip");
    const from = performance.now();
    await new Promise<void>((ended) => {
      expect(audio.play(clip, { ended })?.part()).toBeLessThan(0.1);
      expect(sent.length).toBeGreaterThan(0);
    });
    expect(performance.now() - from).toBeGreaterThan(600);
    expect(sent).toHaveLength(20);
    expect(sent.every((s) => peak(s.pcm) > 5000)).toBe(true);
    expect(clip.ms).toBeCloseTo(400, 0);
  });

  it("records what it receives from each start, in whole frames for the detector", async () => {
    const audio = new StreamAudio({ send: () => undefined });
    audio.receive(tone(100));
    expect(await audio.openMic({})).toBe(false);
    await audio.open();
    const frames: Float32Array[] = [];
    expect(await audio.openMic({ frame: (f) => frames.push(f) })).toBe(true);
    expect(audio.record()).toBe(true);
    expect(await audio.recorded()).toBeNull();
    for (let i = 0; i < 10; i++) audio.receive(tone(20));
    expect((await audio.recorded())?.length).toBe(3200);
    expect(frames.map((f) => f.length)).toEqual([512, 512, 512, 512, 512, 512]);
    expect(audio.level()).toBeGreaterThan(0.1);
    audio.record();
    audio.receive(tone(20));
    expect((await audio.recorded())?.length).toBe(320);
    audio.closeMic();
    audio.receive(tone(20));
    expect(await audio.recorded()).toBeNull();
    expect(audio.record()).toBe(false);
    expect(audio.level()).toBe(0);
  });

  it("plays in real time, 20 ms at a time, and says when it is over", async () => {
    const sent: Int16Array[] = [];
    const audio = new StreamAudio({ send: (pcm) => sent.push(pcm) });
    await audio.open();
    const clip = await audio.clip(wav(tone(300, 220, 24_000), 24_000));
    expect(clip?.ms).toBeCloseTo(300, 0);
    if (!clip) return;
    const from = performance.now();
    await new Promise<void>((ended) => {
      const playing = audio.play(clip, { ended });
      // Some of it goes ahead of its time, never all.
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.length).toBeLessThan(8);
      expect(playing?.part()).toBeLessThan(0.2);
    });
    expect(performance.now() - from).toBeGreaterThanOrEqual(295);
    expect(sent).toHaveLength(15);
    expect(sent.every((s) => s.length === 320)).toBe(true);
  });

  it("is cut off at once, and turned down on a slope, but not an aside", async () => {
    const sent: Int16Array[] = [];
    let cuts = 0;
    const audio = new StreamAudio({ send: (pcm) => sent.push(pcm), cut: () => cuts++ });
    await audio.open();
    const clip = await audio.clip(wav(tone(2000)));
    if (!clip) throw new Error("no clip");
    let ended = 0;
    audio.duck(true);
    const playing = audio.play(clip, { ended: () => ended++ });
    await wait(300);
    expect(peak(sent[0] ?? [])).toBeGreaterThan(peak(sent.at(-1) ?? []) * 1.5);
    expect(peak(sent.at(-1) ?? [])).toBeLessThan(0.12 * 32767);
    playing?.stop();
    expect(ended).toBe(0);
    await wait(60);
    const after = sent.length;
    await wait(60);
    expect({ ended, cuts, more: sent.length - after }).toEqual({ ended: 1, cuts: 1, more: 0 });
    playing?.stop();
    expect(cuts).toBe(1);
    audio.play(clip, { aside: true, ended: () => undefined });
    expect(peak(sent.at(-1) ?? [])).toBeGreaterThan(0.28 * 32767);
    audio.close();
  });

  it("gives null for a sound it can't read", async () => {
    const audio = new StreamAudio({ send: () => undefined });
    expect(await audio.clip(new ArrayBuffer(10))).toBeNull();
  });
});

describe("a conversation in Node", () => {
  /** Hears `lines` in turn, one for each turn; says anything as a tone. */
  async function call(lines: string[], sayMs = 400) {
    const sent: Int16Array[] = [];
    const events: ConversationEvent[] = [];
    const engine: Engine = {
      hear: () => Promise.resolve(lines[0] ?? ""),
      speak: () => Promise.resolve(wav(tone(sayMs))),
    };
    const audio = new StreamAudio({ send: (pcm) => sent.push(pcm) });
    const conversation = new Conversation({
      engine,
      audio,
      agent: (line) => `You said ${line}`,
      fillers: false,
      onEvent: (e) => {
        events.push(e);
        if (e.kind === "heard") lines.shift();
      },
    });
    await conversation.start();
    // The line's sound, always coming, as a call's does.
    let loud = false;
    const line = setInterval(() => {
      audio.receive(tone(20, 220, RATE, loud ? 0.3 : 0.001));
    }, 20);
    return {
      conversation,
      sent,
      events,
      kinds: () => events.map((e) => e.kind),
      say: async (ms: number) => {
        loud = true;
        await wait(ms);
        loud = false;
      },
      until: async (kind: ConversationEvent["kind"], count = 1) => {
        for (let i = 0; i < 200 && events.filter((e) => e.kind === kind).length < count; i++)
          await wait(20);
      },
      end: () => {
        clearInterval(line);
        conversation.stop();
      },
    };
  }

  it("hears a line, asks the agent and says its answer", { timeout: 10_000 }, async () => {
    const c = await call(["what are the risks"]);
    await wait(200);
    await c.say(600);
    await c.until("idle");
    c.end();
    expect(c.kinds().filter((k) => k !== "hearing")).toEqual([
      "started",
      "heard",
      "asked",
      "speaking",
      "turn",
      "idle",
      "idle",
      "ended",
    ]);
    expect(c.conversation.get().messages.map((m) => m.text)).toEqual([
      "what are the risks",
      "You said what are the risks",
    ]);
    expect(c.sent.length).toBeGreaterThanOrEqual(20);
  });

  it("stops talking when it is talked over", { timeout: 10_000 }, async () => {
    const c = await call(["tell me everything", "no wait go back"], 5000);
    await wait(200);
    await c.say(600);
    await c.until("speaking");
    await wait(300);
    await c.say(700);
    await c.until("interrupted");
    const sent = c.sent.length;
    await wait(200);
    expect(c.kinds()).toContain("interrupted");
    expect(c.sent.length).toBe(sent);
    c.end();
  });
});

describe("a reply said as it is made", () => {
  /** A conversation whose engine makes each text's sound in three pieces, 150 ms apart. */
  async function reply(agent: () => AsyncGenerator<string>) {
    const said: string[] = [];
    let first = 0;
    const audio = new StreamAudio({ send: () => (first ||= performance.now()) });
    const conversation = new Conversation({
      engine: {
        hear: () => Promise.resolve(""),
        speak: () => Promise.reject(new Error("asked for the whole")),
        async *speakStream(text) {
          said.push(text);
          for (let i = 0; i < 3; i++) {
            yield wav(tone(200));
            await wait(150);
          }
        },
      },
      agent,
      audio,
      fillers: false,
    });
    await conversation.start();
    const from = performance.now();
    await conversation.send("go");
    while (conversation.get().phase !== "listening") await wait(20);
    const { caption } = conversation.get();
    conversation.stop();
    return { said, caption, firstMs: first - from };
  }

  it("starts with the first of its sound, not the last", async () => {
    const { said, firstMs } = await reply(async function* () {
      yield "All of it at once.";
      await Promise.resolve();
    });
    expect(said).toEqual(["All of it at once."]);
    expect(firstMs).toBeLessThan(250);
  });

  it("starts a long sentence before it is written, its words apart and none lost", async () => {
    const text = "I'm sorry, I can't check the goal section today. It isn't here.";
    const { said, caption } = await reply(async function* () {
      for (const word of text.split(/(?<= )/)) {
        yield word;
        await wait(40);
      }
    });
    expect(said[0]).toBe("I'm sorry,");
    expect(said.join(" ")).toBe(text);
    expect(caption).toBe(text);
  });
});
