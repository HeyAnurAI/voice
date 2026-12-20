import type { Agent, Engine, ReplyEvent } from "./conversation.ts";

/** The engine's calls by name (`engineCalls` in @heyanurai/voice/node), each with its arguments and answer. */
export type EngineCall = <K extends keyof EngineWire>(
  name: K,
  args: EngineWire[K]["args"],
) => Promise<EngineWire[K]["answer"]>;

/** What goes over the wire, whatever carries it: sound as base64 16-bit PCM at 16 kHz. */
export type EngineWire = {
  hear: { args: { pcm: string; turn?: boolean }; answer: { text: string } };
  listen: { args: { pcm: string; fresh?: boolean }; answer: { sure: number[] | null } };
  speak: { args: { text: string; voice?: string }; answer: { wav: string | null } };
};

/**
 * An engine that runs elsewhere (another process, a server), reached by `call`: a page
 * gives each call to whatever carries it, as Electron's IPC, a socket or a pipe.
 */
export function remoteEngine(call: EngineCall): Engine {
  return {
    hear: async (pcm, { turn }) =>
      (await call("hear", { pcm: base64Of(pcm), ...(turn ? { turn: true } : {}) })).text,
    listen: async (pcm, { fresh }) =>
      (await call("listen", { pcm: base64Of(pcm), ...(fresh ? { fresh: true } : {}) })).sure,
    speak: async (text, { voice }) => {
      const { wav } = await call("speak", { text, ...(voice ? { voice } : {}) });
      return wav ? bytesOf(wav).buffer : null;
    },
  };
}

function base64Of(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/**
 * An agent that answers elsewhere, as `serve` answers at `/agent`: the line goes as
 * `{ "line": … }` in a POST, and the reply comes back as one JSON event a line, as it is
 * written. Stopping the answer (`Turn.signal`) ends the request, which stops the work there.
 */
export function remoteAgent(url: string | URL): Agent {
  return (line, { signal }) => ({
    async *[Symbol.asyncIterator]() {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ line }),
        signal,
      });
      if (!res.ok || !res.body) throw new Error(`The agent answered ${String(res.status)}.`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        rest += value;
        for (let at = rest.indexOf("\n"); at >= 0; at = rest.indexOf("\n")) {
          const one = rest.slice(0, at).trim();
          rest = rest.slice(at + 1);
          if (one) yield JSON.parse(one) as ReplyEvent;
        }
      }
      if (rest.trim()) yield JSON.parse(rest) as ReplyEvent;
    },
  });
}
