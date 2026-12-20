import { describe, expect, it } from "vitest";
import { remoteEngine, type EngineCall } from "./remote.ts";

describe("an engine reached by calls", () => {
  it("sends sound as base64 PCM and gives back what was heard", async () => {
    const sent: unknown[] = [];
    const call = ((name: string, args: unknown) => {
      sent.push([name, args]);
      return Promise.resolve({ text: "hello", sure: [0.9], wav: btoa("RIFF") });
    }) as EngineCall;
    const engine = remoteEngine(call);
    expect(await engine.hear(Int16Array.from([1, -1]), { turn: true })).toBe("hello");
    expect(await engine.listen?.(Int16Array.from([0]), {})).toEqual([0.9]);
    const wav = await engine.speak("Hi.", { voice: "Harper" });
    expect(new TextDecoder().decode(wav ?? new ArrayBuffer(0))).toBe("RIFF");
    expect(sent).toEqual([
      ["hear", { pcm: btoa("\x01\x00\xff\xff"), turn: true }],
      ["listen", { pcm: btoa("\x00\x00") }],
      ["speak", { text: "Hi.", voice: "Harper" }],
    ]);
  });

  it("gives no sound when the engine couldn't say it", async () => {
    const engine = remoteEngine(() => Promise.resolve({ wav: null }));
    expect(await engine.speak("Hi.", {})).toBeNull();
  });
});
