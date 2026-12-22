import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { remoteEngine, type EngineCall } from "../remote.ts";
import { engineCalls } from "./calls.ts";
import { VoiceEngine } from "./engine.ts";
import { localEngine } from "./local-engine.ts";
import type { DetectingPart, EndingPart, HearingPart, SpeakingPart } from "./parts.ts";

const hear: HearingPart = {
  name: "hear",
  ready: () => Promise.resolve(),
  hear: () => Promise.resolve(""),
};
const speak: SpeakingPart = {
  name: "speak",
  ready: () => Promise.resolve(),
  speak: () => Promise.resolve(),
};
/** Remembers: says how many times it was given sound since it began. */
const counting = (name = "counting"): DetectingPart => ({
  name,
  ready: () => Promise.resolve(),
  listener: () => {
    let times = 0;
    return () => Promise.resolve([++times]);
  },
});
/** As sure as the loudest it is given. */
const loudest: EndingPart = {
  name: "loudest",
  ready: () => Promise.resolve(),
  finished: (pcm) => Promise.resolve(Math.max(...pcm)),
};
async function engine(): Promise<VoiceEngine> {
  const e = new VoiceEngine({
    dir: path.join(mkdtempSync(path.join(tmpdir(), "voice-mic-")), "voice"),
    hear,
    speak,
    detect: counting(),
    endTurn: loudest,
    choices: { detect: [counting("another")] },
  });
  await e.setOn(true);
  await e.fetchBehind();
  return e;
}
const sound = (v: number) => new Float32Array(1600).fill(v);
const ints = (v: number) => new Int16Array(1600).fill(v * 32768);

describe("microphones on one engine", () => {
  it("each follow their own sound, and the engine's own apart from them", async () => {
    const e = await engine();
    const [a, b] = [e.microphone(), e.microphone()];
    expect(await a.finished({ ms: 1000 })).toBeNull();
    expect(await a.listen(sound(0.25))).toEqual([1]);
    expect(await b.listen(sound(0.5))).toEqual([1]);
    expect(await a.listen(sound(0.25))).toEqual([2]);
    expect(await a.finished({ ms: 1000 })).toBe(0.25);
    expect(await b.finished({ ms: 1000 })).toBe(0.5);
    expect(await e.finished({ ms: 1000 })).toBeNull();
    // One opened again forgets only its own.
    expect(await b.listen(sound(0.125), { fresh: true })).toEqual([1]);
    expect(await b.finished({ ms: 1000 })).toBe(0.125);
    expect(await a.listen(sound(0.25))).toEqual([3]);
  });

  it("take up another detector, and forget what they heard once the engine is closed", async () => {
    const e = await engine();
    const mic = e.microphone();
    await mic.listen(sound(0.5));
    await e.choose("detect", "another");
    await new Promise((r) => setTimeout(r, 0));
    expect(await mic.listen(sound(0.5))).toEqual([1]);
    await e.close();
    expect(await mic.listen(sound(0.25))).toBeNull();
    await e.setOn(true);
    await e.fetchBehind();
    expect(await mic.listen(sound(0.25))).toEqual([1]);
    expect(await mic.finished({ ms: 60_000 })).toBe(0.25);
  });

  it("are one for each conversation in this process", async () => {
    const e = await engine();
    const [a, b] = [localEngine(e), localEngine(e)];
    await a.listen?.(ints(0.25), {});
    expect(await b.listen?.(ints(0.5), {})).toEqual([1]);
    expect(await a.finished?.({ ms: 1000 })).toBe(0.25);
    expect(await b.finished?.({ ms: 1000 })).toBe(0.5);
  });
});

describe("pages on one engine", () => {
  const pages = (e: VoiceEngine) => {
    const calls = engineCalls(() => e) as unknown as Record<string, (a: unknown) => unknown>;
    const sent: unknown[] = [];
    const call = ((name: string, args: unknown) => {
      sent.push(args);
      return Promise.resolve(calls[name]?.(args));
    }) as EngineCall;
    return {
      sent,
      page: (microphone?: string) => remoteEngine(call, microphone ? { microphone } : {}),
    };
  };

  it("keep apart by the names they give, and share one where they give none", async () => {
    const { page, sent } = pages(await engine());
    const [a, b, plain, other] = [page("a"), page("b"), page(), page()];
    await a.listen?.(ints(0.25), {});
    expect(await b.listen?.(ints(0.5), {})).toEqual([1]);
    expect(await a.listen?.(ints(0.25), {})).toEqual([2]);
    expect(await a.finished?.({ ms: 1000 })).toBe(0.25);
    expect(await plain.listen?.(ints(0.125), {})).toEqual([1]);
    expect(await other.listen?.(ints(0.125), {})).toEqual([2]);
    // A page with no name sends what it always did: an app may refuse a field it doesn't know.
    expect(Object.keys(sent.at(-1) as object)).toEqual(["pcm"]);
  });

  it("are let go of, the longest unheard first, past 64", async () => {
    const { page } = pages(await engine());
    const first = page("first");
    const second = page("second");
    await first.listen?.(ints(0.1), {});
    await second.listen?.(ints(0.1), {});
    await first.listen?.(ints(0.1), {});
    for (let i = 0; i < 63; i++) await page(`p${String(i)}`).listen?.(ints(0.1), {});
    expect(await first.listen?.(ints(0.1), {})).toEqual([3]);
    expect(await second.listen?.(ints(0.1), {})).toEqual([1]);
  });
});
