import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { Tokenizer } from "@huggingface/tokenizers";
import type * as Ort from "onnxruntime-node";
import { RATE } from "../../audio.ts";

/** What was said, from sound at 16 kHz, one channel. */
export type Hearer = ((pcm: Float32Array) => Promise<string>) & { release: () => Promise<void> };

const START = 1;
const END = 2;

/**
 * Moonshine, run with the ONNX runtime the app already has: its encoder reads
 * the sound once, its decoder writes a word-piece at a time until it ends.
 */
export async function loadHearer(dir: string, onnx: string): Promise<Hearer> {
  const ort = createRequire(import.meta.url)(onnx) as typeof Ort;
  const opts = { intraOpNumThreads: 4, interOpNumThreads: 1 };
  const [enc, dec, json, config] = await Promise.all([
    ort.InferenceSession.create(path.join(dir, "onnx/encoder_model_quantized.onnx"), opts),
    ort.InferenceSession.create(path.join(dir, "onnx/decoder_model_merged_quantized.onnx"), opts),
    readFile(path.join(dir, "tokenizer.json"), "utf8"),
    readFile(path.join(dir, "tokenizer_config.json"), "utf8"),
  ]);
  const tokenizer = new Tokenizer(JSON.parse(json) as object, JSON.parse(config) as object);
  const pasts = dec.inputNames.filter((n) => n.startsWith("past_key_values."));
  const meta = dec.inputMetadata as readonly { name: string; shape?: readonly unknown[] }[];
  // Before the first word-piece there is nothing remembered: each memory starts empty, in its own shape.
  const empty = (name: string) => {
    const shape = meta.find((m) => m.name === name)?.shape ?? [1, 8, 0, 52];
    return new ort.Tensor(
      "float32",
      new Float32Array(0),
      shape.map((x, i) => (typeof x === "number" ? x : i === 0 ? 1 : 0)),
    );
  };
  const input = enc.inputNames[0] ?? "input_values";
  const output = enc.outputNames[0] ?? "last_hidden_state";

  const hear = async (pcm: Float32Array): Promise<string> => {
    if (pcm.length < 1600) return "";
    const heard = (await enc.run({ [input]: new ort.Tensor("float32", pcm, [1, pcm.length]) }))[
      output
    ];
    if (!heard) return "";
    let past: Record<string, Ort.Tensor> = Object.fromEntries(pasts.map((n) => [n, empty(n)]));
    const ids: number[] = [START];
    // About six word-pieces a second is as fast as anyone speaks: past that, it is making words up.
    const most = Math.ceil((pcm.length / RATE) * 6.5) + 4;
    for (let step = 0; step < most; step++) {
      const out = await dec.run({
        ...past,
        encoder_hidden_states: heard,
        input_ids: new ort.Tensor(
          "int64",
          BigInt64Array.from([BigInt(ids.at(-1) ?? START)]),
          [1, 1],
        ),
        use_cache_branch: new ort.Tensor("bool", [step > 0], [1]),
      });
      const logits = out.logits?.data as Float32Array | undefined;
      if (!logits) break;
      let best = 0;
      for (let i = 1; i < logits.length; i++) if ((logits[i] ?? 0) > (logits[best] ?? 0)) best = i;
      if (best === END) break;
      ids.push(best);
      const next: Record<string, Ort.Tensor> = {};
      for (const n of pasts) {
        // What it remembers of the sound is worked out once; only what it remembers of its own words moves on.
        const kept =
          step > 0 && n.includes("encoder")
            ? past[n]
            : out[n.replace("past_key_values", "present")];
        if (kept) next[n] = kept;
      }
      past = next;
    }
    return tokenizer.decode(ids.slice(1), { skip_special_tokens: true }).trim();
  };
  return Object.assign(hear, {
    release: async () => {
      await enc.release();
      await dec.release();
    },
  });
}
