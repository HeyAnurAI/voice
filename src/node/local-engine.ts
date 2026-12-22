import type { Engine } from "../types.ts";
import type { VoiceEngine } from "./engine.ts";

/**
 * A `VoiceEngine` as a conversation in this process takes it: no calls to carry, unlike a page's
 * (`engineCalls`). One conversation at a time: the engine keeps one microphone's sound.
 */
export function localEngine(engine: VoiceEngine): Engine {
  return {
    hear: (pcm, { turn }) => engine.hear(floats(pcm), { turn: turn === true }),
    listen: (pcm, { fresh }) => engine.listen(floats(pcm), { fresh: fresh === true }),
    finished: ({ ms }) => engine.finished({ ms }),
    speak: async (text, { voice }) => {
      const pieces: Uint8Array[] = [];
      const ok = await engine.speak(text, { piece: (wav) => pieces.push(wav), voice });
      const [wav] = pieces;
      // A copy of its own: a piece may be a window on a larger buffer.
      return ok && wav ? new Uint8Array(wav).buffer : null;
    },
  };
}

const floats = (pcm: Int16Array) => Float32Array.from(pcm, (v) => v / 32768);
