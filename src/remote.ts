import type { EngineStatus, Models, Role, VoiceInfo } from "./catalog.ts";
import type { Agent, Engine, ReplyEvent } from "./types.ts";

/** The engine's calls by name (`engineCalls` in @heyanurai/voice/node), each with its arguments and answer. */
export type EngineCall = <K extends keyof EngineWire>(
  name: K,
  args: EngineWire[K]["args"],
) => Promise<EngineWire[K]["answer"]>;

/** What goes over the wire, whatever carries it: sound as base64 16-bit PCM at 16 kHz. */
export type EngineWire = {
  hear: { args: { pcm: string; turn?: boolean }; answer: { text: string } };
  listen: {
    args: { pcm: string; fresh?: boolean; microphone?: string };
    answer: { sure: number[] | null };
  };
  finished: { args: { ms: number; microphone?: string }; answer: { sure: number | null } };
  /**
   * With `stream`, the first of the sound, and in `more` a name for the rest: asked for by it, a
   * piece at a time, until an answer has none.
   */
  speak: {
    args: { text: string; voice?: string; stream?: boolean; more?: string };
    answer: { wav: string | null; more?: string };
  };
  status: { args: Record<string, never>; answer: EngineStatus };
  models: { args: Record<string, never>; answer: Models | null };
  choose: { args: { role: Role; name: string | null }; answer: Models | null };
  voices: { args: Record<string, never>; answer: { voices: readonly VoiceInfo[] } };
};

/** An engine reached by calls, with what a settings page asks of it too. */
export type RemoteEngine = Engine & {
  /** Each part's state, and how far along a download is. */
  status: () => Promise<EngineStatus>;
  /** Each role's parts, which is chosen, and whether each one's files are here. */
  models: () => Promise<Models | null>;
  /** Switch a role to another part (null empties an optional one); gives the models after. */
  choose: (role: Role, name: string | null) => Promise<Models | null>;
  /** The speaking part's voices. */
  voices: () => Promise<readonly VoiceInfo[]>;
};

export type RemoteEngineOptions = {
  /**
   * This page's name for its microphone, its own among the pages one engine answers
   * (`crypto.randomUUID()`), so their sound isn't mixed. It goes with each `listen` and
   * `finished`. Left out, the engine has one microphone, as an app with one window needs.
   */
  microphone?: string;
};

/**
 * An engine that runs elsewhere (another process, a server), reached by `call`: a page
 * gives each call to whatever carries it, as Electron's IPC, a socket or a pipe.
 */
export function remoteEngine(call: EngineCall, options: RemoteEngineOptions = {}): RemoteEngine {
  const mic = options.microphone ? { microphone: options.microphone } : {};
  return {
    status: () => call("status", {}),
    models: () => call("models", {}),
    choose: (role, name) => call("choose", { role, name }),
    voices: async () => (await call("voices", {})).voices,
    hear: async (pcm, { turn }) =>
      (await call("hear", { pcm: base64Of(pcm), ...(turn ? { turn: true } : {}) })).text,
    listen: async (pcm, { fresh }) =>
      (await call("listen", { pcm: base64Of(pcm), ...(fresh ? { fresh: true } : {}), ...mic }))
        .sure,
    finished: async ({ ms }) => (await call("finished", { ms, ...mic })).sure,
    speak: async (text, { voice }) => {
      const { wav } = await call("speak", { text, ...(voice ? { voice } : {}) });
      return wav ? bytesOf(wav).buffer : null;
    },
    async *speakStream(text, { voice }) {
      let { wav, more } = await call("speak", { text, stream: true, ...(voice ? { voice } : {}) });
      if (wav) yield bytesOf(wav).buffer;
      while (more) {
        ({ wav, more } = await call("speak", { text: "", more }));
        if (wav) yield bytesOf(wav).buffer;
      }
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
  return (line, turn) => ({
    async *[Symbol.asyncIterator]() {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          line,
          messages: turn.messages,
          conversationId: turn.conversationId,
        }),
        signal: turn.signal,
      });
      if (!res.ok || !res.body) throw new Error(`The agent answered ${String(res.status)}.`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = "";
      // However reading ends, the request does: its connection is freed, and the server stops
      // the agent's work.
      try {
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
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    },
  });
}
