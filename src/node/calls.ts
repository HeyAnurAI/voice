import { randomUUID } from "node:crypto";
import type { EngineStatus, Models, Role, VoiceInfo } from "../catalog.ts";
import type { VoiceEngine } from "./engine.ts";
import type { Microphone } from "./microphone.ts";
import { spokenPieces } from "./pieces.ts";

/**
 * The engine's calls as a page makes them, over whatever carries them: an app's IPC,
 * or a JSON line each way (stdio.ts). Sound goes as base64 16-bit PCM at 16 kHz.
 */

const OFF: EngineStatus = {
  on: false,
  progress: null,
  parts: { hear: "none", hearTurn: "none", speak: "none", detect: "none", endTurn: "none" },
  errors: {},
  downloads: [],
  dir: "",
};

/** Sound at 16 kHz, one channel, 16-bit, from base64, as the page sends it. */
export function pcmFrom(base64: string): Float32Array {
  const bytes = Buffer.from(base64, "base64");
  const sound = new Float32Array(Math.floor(bytes.length / 2));
  for (let i = 0; i < sound.length; i++) sound[i] = bytes.readInt16LE(i * 2) / 32768;
  return sound;
}

/** How many microphones are followed at once: past it, the one longest unheard is let go of. */
const MOST = 64;

/** Each page's microphone by the name it gives; the engine's own for a page that gives none. */
function microphones() {
  let of: VoiceEngine | null = null;
  const named = new Map<string, Microphone>();
  return (
    engine: VoiceEngine,
    name: string | undefined,
  ): Pick<Microphone, "listen" | "finished"> => {
    if (!name) return engine;
    // Another engine since: its models aren't the old one's.
    if (of !== engine) named.clear();
    of = engine;
    const mic = named.get(name) ?? engine.microphone();
    named.delete(name);
    named.set(name, mic);
    const [oldest] = named.keys();
    if (named.size > MOST && oldest !== undefined) named.delete(oldest);
    return mic;
  };
}

/** How long the rest of a sound is kept for a page that has stopped asking for it. */
const KEPT_MS = 30_000;

/** Sounds partly given, each by a name of its own until its last piece is. */
function sounds() {
  const named = new Map<string, AsyncGenerator<Uint8Array>>();
  return {
    /** Its next piece, and its name while there is more. */
    async next(from: AsyncGenerator<Uint8Array>): Promise<{ wav: string | null; more?: string }> {
      const piece = await from.next();
      if (piece.done) return { wav: null };
      const more = randomUUID();
      named.set(more, from);
      setTimeout(() => named.delete(more), KEPT_MS).unref();
      return { wav: Buffer.from(piece.value).toString("base64"), more };
    },
    take(name: string): AsyncGenerator<Uint8Array> | undefined {
      const from = named.get(name);
      named.delete(name);
      return from;
    },
  };
}

export function engineCalls(voice: () => VoiceEngine | null) {
  const microphone = microphones();
  const partly = sounds();
  return {
    status: async (): Promise<EngineStatus> => (await voice()?.status()) ?? OFF,
    set: async ({ on }: { on: boolean }): Promise<EngineStatus> => {
      await voice()?.setOn(on);
      return (await voice()?.status()) ?? OFF;
    },
    warm: async (): Promise<Record<string, never>> => {
      await voice()?.warm();
      return {};
    },
    hear: async ({ pcm, turn }: { pcm: string; turn?: boolean | undefined }) => {
      const v = voice();
      if (!v) return { text: "" };
      return { text: await v.hear(pcmFrom(pcm), { turn: turn === true }).catch(() => "") };
    },
    listen: async ({
      pcm,
      fresh,
      microphone: name,
    }: {
      pcm: string;
      fresh?: boolean | undefined;
      microphone?: string | undefined;
    }) => {
      const v = voice();
      if (!v) return { sure: null };
      return { sure: await microphone(v, name).listen(pcmFrom(pcm), { fresh: fresh === true }) };
    },
    finished: async ({ ms, microphone: name }: { ms: number; microphone?: string | undefined }) => {
      const v = voice();
      return { sure: v ? await microphone(v, name).finished({ ms }) : null };
    },
    models: async (): Promise<Models | null> => (await voice()?.models()) ?? null,
    choose: async ({ role, name }: { role: Role; name: string | null }): Promise<Models | null> => {
      await voice()?.choose(role, name);
      return (await voice()?.models()) ?? null;
    },
    voices: (): Promise<{ voices: readonly VoiceInfo[] }> =>
      Promise.resolve({ voices: voice()?.voices() ?? [] }),
    speak: async ({
      text,
      voice: name,
      stream,
      more,
    }: {
      text: string;
      voice?: string | undefined;
      stream?: boolean | undefined;
      more?: string | undefined;
    }): Promise<{ wav: string | null; more?: string }> => {
      const v = voice();
      if (more) {
        const rest = partly.take(more);
        return rest ? partly.next(rest) : { wav: null };
      }
      if (stream && v) return partly.next(spokenPieces(v, text, name));
      const pieces: Uint8Array[] = [];
      const ok = v ? await v.speak(text, { piece: (wav) => pieces.push(wav), voice: name }) : false;
      return { wav: ok && pieces[0] ? Buffer.from(pieces[0]).toString("base64") : null };
    },
  };
}
