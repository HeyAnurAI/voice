import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { remoteEngine, type EngineCall } from "../remote.ts";
import type { Engine } from "../types.ts";
import { engineCalls } from "./calls.ts";
import { VoiceEngine } from "./engine.ts";
import { localEngine } from "./local-engine.ts";
import type { SpeakContext } from "./parts.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const bytes = (s: string) => new TextEncoder().encode(s);

/** An engine whose part gives a word at a time where it is asked to, and else the whole. */
async function engineOf(speak?: (text: string, context: SpeakContext) => Promise<void>) {
  const engine = new VoiceEngine({
    dir: mkdtempSync(path.join(tmpdir(), "voice-pieces-")),
    hear: { name: "hear", ready: () => Promise.resolve(), hear: () => Promise.resolve("") },
    speak: {
      name: "speak",
      ready: () => Promise.resolve(),
      speak:
        speak ??
        (async (text, { piece, stream, voice }) => {
          if (!stream) {
            piece(bytes(`${voice ?? "own"}: ${text}`));
            return;
          }
          for (const word of text.split(" ")) {
            piece(bytes(word));
            await wait(20);
          }
        }),
    },
  });
  await engine.setOn(true);
  await engine.fetchBehind();
  return engine;
}
/** The engine as a page reaches it, each call and answer through JSON as a server's go. */
function remote(engine: VoiceEngine, change: (args: object) => object = (a) => a): Engine {
  const calls = engineCalls(() => engine) as unknown as Record<string, (a: unknown) => unknown>;
  const call = async (name: string, args: object) =>
    JSON.parse(
      JSON.stringify(await calls[name]?.(JSON.parse(JSON.stringify(change(args))))),
    ) as unknown;
  return remoteEngine(call as unknown as EngineCall);
}
const all = async (engine: Engine, text: string) => {
  const got: string[] = [];
  for await (const wav of engine.speakStream?.(text, {}) ?? [])
    got.push(new TextDecoder().decode(wav));
  return got;
};

describe("a text's sound as it is made", () => {
  it.each([
    ["in this process", localEngine],
    ["over calls", remote],
  ])("%s: every piece, in order, and still the whole where that is asked for", async (_, to) => {
    const engine = to(await engineOf());
    expect(await all(engine, "one two three")).toEqual(["one", "two", "three"]);
    const whole = await engine.speak("one two", { voice: "Ann" });
    expect(new TextDecoder().decode(whole ?? new ArrayBuffer(0))).toBe("Ann: one two");
  });

  it("gives the first piece without waiting for the last", async () => {
    const engine = remote(
      await engineOf(async (_text, { piece }) => {
        piece(bytes("first"));
        await wait(400);
        piece(bytes("last"));
      }),
    );
    const from = performance.now();
    for await (const _ of engine.speakStream?.("x", {}) ?? []) break;
    expect(performance.now() - from).toBeLessThan(200);
  });

  it("is none when it can't be said, and what came when it breaks off", async () => {
    const none = await engineOf(() => Promise.reject(new Error("no")));
    expect(await all(remote(none), "one")).toEqual([]);
    expect(await all(localEngine(none), "one")).toEqual([]);
    const broken = await engineOf(async (_text, { piece }) => {
      piece(bytes("one"));
      await wait(10);
      throw new Error("gone");
    });
    expect(await all(remote(broken), "one two")).toEqual(["one"]);
  });

  it("is the whole from an engine that doesn't know of pieces", async () => {
    // An app that passes on only the arguments it knew before this.
    const old = remote(await engineOf(), ({ stream: _, ...rest }: { stream?: boolean }) => rest);
    expect(await all(old, "one two")).toEqual(["own: one two"]);
  });

  it("asked for by a name it never gave, or gave already, is nothing", async () => {
    const calls = engineCalls(await engineOf().then((e) => () => e));
    expect(await calls.speak({ text: "", more: "constructor" })).toEqual({ wav: null });
    const first = await calls.speak({ text: "one two", stream: true });
    expect(first.more).toBeTruthy();
    await calls.speak({ text: "", more: first.more });
    expect(await calls.speak({ text: "", more: first.more })).toEqual({ wav: null });
  });
});
