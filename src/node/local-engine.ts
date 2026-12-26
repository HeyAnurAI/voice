import type { Engine } from "../types.ts";
import type { VoiceEngine } from "./engine.ts";
import { spokenPieces } from "./pieces.ts";

/**
 * A `VoiceEngine` as a conversation in this process takes it: no calls to carry, unlike a page's
 * (`engineCalls`). One for each conversation: each has a microphone of its own, and they share
 * the engine's models.
 */
export function localEngine(engine: VoiceEngine): Engine {
  const microphone = engine.microphone();
  return {
    hear: (pcm, { turn }) => engine.hear(floats(pcm), { turn: turn === true }),
    listen: (pcm, { fresh }) => microphone.listen(floats(pcm), { fresh: fresh === true }),
    finished: ({ ms }) => microphone.finished({ ms }),
    speak: async (text, { voice }) => {
      const pieces: Uint8Array[] = [];
      const ok = await engine.speak(text, { piece: (wav) => pieces.push(wav), voice });
      const [wav] = pieces;
      // A copy of its own: a piece may be a window on a larger buffer.
      return ok && wav ? new Uint8Array(wav).buffer : null;
    },
    async *speakStream(text, { voice }) {
      for await (const wav of spokenPieces(engine, text, voice)) yield new Uint8Array(wav).buffer;
    },
  };
}

const floats = (pcm: Int16Array) => Float32Array.from(pcm, (v) => v / 32768);
