import { createRequire } from "node:module";
import { rm } from "node:fs/promises";
import path from "node:path";
import type * as Ort from "onnxruntime-node";
import { fetchTo, has } from "../fetch-to.ts";
import type { DetectingPart, Listener } from "../parts.ts";
import { FRAME, RATE } from "../../audio.ts";

/** Silero VAD: whether sound is a person's voice (speech.ts). */
export const SPEECH_FILE = "model.onnx";
export const SPEECH_FROM =
  "https://huggingface.co/onnx-community/silero-vad/resolve/e71cae966052b992a7eca6b17738916ce0eca4ec/onnx/";
export const SPEECH_SHA256 = "a4a068cd6cf1ea8355b84327595838ca748ec29a25bc91fc82e6c299ccdc5808";

/** Silero hears 32 ms at a time (`FRAME`), with the 4 ms before it. */
const BEFORE = 64;

/**
 * When Silero's memory of what it has heard is cleared: each two seconds of sound, but only once
 * nobody has spoken for a moment. Left alone, it grows less sure of the voice that comes after a
 * long quiet or music, most of all at a phone's quality: a "no" after 20 s went unnoticed 5 times
 * in 44, and over music 36 in 44. Cleared mid-word, it would lose the word. Pipecat's rule for
 * the same model (their silero.py, October 2026), with its wait for the person to be quiet.
 */
const CLEAR_EACH = (2 * RATE) / FRAME;
const QUIET_FRAMES = 7;
const SURELY_NONE = 0.1;

/** Given how sure each frame is a voice, says after which to clear the memory. */
export function clearing(): (sure: number) => boolean {
  let since = 0;
  let quiet = 0;
  return (sure) => {
    since += 1;
    quiet = sure < SURELY_NONE ? quiet + 1 : 0;
    if (since < CLEAR_EACH || quiet < QUIET_FRAMES) return false;
    since = 0;
    return true;
  };
}

/**
 * Silero VAD (2 MB, MIT), on the ONNX runtime the app already has: whether
 * sound is a person's voice, which loudness can't say. A door, a fan or the
 * murmur echo cancelling leaves is loud and not a voice.
 */
/** `runtime`: the ONNX runtime for Node, by name or path; the one installed beside this package by default. */
export function silero(options: { runtime?: string } = {}): DetectingPart {
  const onnx = options.runtime ?? "onnxruntime-node";
  let session: Promise<Ort.InferenceSession> | null = null;
  const at = (dir: string) => path.join(dir, "silero-vad", SPEECH_FILE);
  return {
    name: "silero-vad",
    label: "Silero VAD",
    about: "Tells a voice from noise",
    licence: "MIT",
    has: ({ dir }) => has(at(dir)),
    bytes: 2_243_022,
    remove: async ({ dir }) => {
      await rm(path.dirname(at(dir)), { recursive: true, force: true });
    },
    close: async () => {
      const was = session;
      session = null;
      await (await was?.catch(() => null))?.release();
    },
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
      const nothing = () => new ort.Tensor("float32", new Float32Array(2 * 128), [2, 1, 128]);
      const clears = clearing();
      let state: Ort.Tensor = nothing();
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
          const p = (out.output?.data as Float32Array | undefined)?.[0] ?? 0;
          sure.push(p);
          if (clears(p)) {
            state = nothing();
            before = new Float32Array(BEFORE);
          }
        }
        rest = all.slice(from);
        return sure;
      };
    },
  };
}
