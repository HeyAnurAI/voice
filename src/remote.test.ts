import { describe, expect, it } from "vitest";
import { remoteAgent, remoteEngine, type EngineCall } from "./remote.ts";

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

describe("an agent reached at a URL", () => {
  it("ends its request when reading stops early, so the server can stop the work", async () => {
    const { createServer } = await import("node:http");
    let closed = false;
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.write(`${JSON.stringify({ kind: "text", text: "First. " })}\n`);
      res.on("close", () => {
        closed = true;
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    const agent = remoteAgent(`http://127.0.0.1:${String(port)}/agent`);
    const answer = agent("hi", {
      signal: new AbortController().signal,
      messages: [],
      conversationId: "c",
    }) as AsyncIterable<unknown>;
    for await (const _ of answer) break;
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the server's handler sets closed
    for (let i = 0; i < 50 && !closed; i++) await new Promise((r) => setTimeout(r, 20));
    server.close();
    expect(closed).toBe(true);
  });
});
