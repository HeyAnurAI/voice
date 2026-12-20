import { createRequire } from "node:module";
import path from "node:path";
import type * as Ort from "onnxruntime-node";
import { fetchTo, has } from "./fetch-to.ts";
import type { DetectingPart, Listener } from "./parts.ts";
import { SPEECH_FILE, SPEECH_FROM, SPEECH_SHA256 } from "./files.ts";

const RATE = 16_000;
/** Silero hears 32 ms at a time, with the 4 ms before it. */
const FRAME = 512;
const BEFORE = 64;
/** How sure it must be that a frame is a voice. */
export const VOICED = 0.5;

/** Enough voice to be a word: about an eighth of a second of it. "Yes" and "stop" pass. */
export const hasSpeech = (sure: readonly number[]) => sure.filter((p) => p >= VOICED).length >= 4;

/**
 * Silero VAD (2 MB, MIT), on the ONNX runtime the app already has: whether
 * sound is a person's voice, which loudness can't say. A door, a fan or the
 * murmur echo cancelling leaves is loud and not a voice.
 */
export function silero(onnx: string): DetectingPart {
  let session: Promise<Ort.InferenceSession> | null = null;
  const at = (dir: string) => path.join(dir, "silero-vad", SPEECH_FILE);
  return {
    name: "silero-vad",
    bytes: 2_000_000,
    ready: async ({ dir, fetching, signal }) => {
      if (await has(at(dir))) return;
      fetching();
      await fetchTo(SPEECH_FROM + SPEECH_FILE, at(dir), SPEECH_SHA256, signal);
    },
    listener: ({ dir }): Listener => {
      const ort = createRequire(import.meta.url)(onnx) as typeof Ort;
      session ??= ort.InferenceSession.create(at(dir), {
        intraOpNumThreads: 1,
        interOpNumThreads: 1,
      });
      const sr = new ort.Tensor("int64", BigInt64Array.from([BigInt(RATE)]), []);
      let state: Ort.Tensor = new ort.Tensor("float32", new Float32Array(2 * 128), [2, 1, 128]);
      let before = new Float32Array(BEFORE);
      let rest = new Float32Array(0);
      return async (pcm) => {
        const s = await session;
        if (!s) return [];
        const all = new Float32Array(rest.length + pcm.length);
        all.set(rest);
        all.set(pcm, rest.length);
        const sure: number[] = [];
        let from = 0;
        for (; from + FRAME <= all.length; from += FRAME) {
          const input = new Float32Array(BEFORE + FRAME);
          input.set(before);
          input.set(all.subarray(from, from + FRAME), BEFORE);
          const out = await s.run({
            input: new ort.Tensor("float32", input, [1, input.length]),
            state,
            sr,
          });
          if (out.stateN) state = out.stateN;
          before = input.slice(FRAME);
          sure.push((out.output?.data as Float32Array | undefined)?.[0] ?? 0);
        }
        rest = all.slice(from);
        return sure;
      };
    },
  };
}
