import type { EngineStatus, Models, Role, VoiceInfo } from "../catalog.ts";
import type { VoiceEngine } from "./engine.ts";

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

export function engineCalls(voice: () => VoiceEngine | null) {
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
    listen: async ({ pcm, fresh }: { pcm: string; fresh?: boolean | undefined }) => {
      const v = voice();
      if (!v) return { sure: null };
      return { sure: await v.listen(pcmFrom(pcm), { fresh: fresh === true }) };
    },
    finished: async ({ ms }: { ms: number }) => ({
      sure: (await voice()?.finished({ ms })) ?? null,
    }),
    models: async (): Promise<Models | null> => (await voice()?.models()) ?? null,
    choose: async ({ role, name }: { role: Role; name: string | null }): Promise<Models | null> => {
      await voice()?.choose(role, name);
      return (await voice()?.models()) ?? null;
    },
    voices: (): Promise<{ voices: readonly VoiceInfo[] }> =>
      Promise.resolve({ voices: voice()?.voices() ?? [] }),
    speak: async ({ text, voice: name }: { text: string; voice?: string | undefined }) => {
      // One piece today; a part that streams gives several, and this call grows an event then.
      const pieces: Uint8Array[] = [];
      const v = voice();
      const ok = v ? await v.speak(text, { piece: (wav) => pieces.push(wav), voice: name }) : false;
      return { wav: ok && pieces[0] ? Buffer.from(pieces[0]).toString("base64") : null };
    },
  };
}
