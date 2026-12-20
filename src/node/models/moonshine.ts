import path from "node:path";
import { fetchTo, has } from "../fetch-to.ts";
import { loadHearer, type Hearer } from "./moonshine-model.ts";
import type { HearingPart } from "../parts.ts";

/** Moonshine base, 8-bit: its two models and its tokenizer. */
const HEAR_FILES = [
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
  "tokenizer.json",
  "tokenizer_config.json",
] as const;
const HEAR_FROM = "https://huggingface.co/onnx-community/moonshine-base-ONNX/resolve/main/";

/**
 * Moonshine base (63 MB, MIT), on the ONNX runtime the app already has. It
 * hears a whole stretch at once, so `soFar` is told once, at the end.
 */
/** Moonshine's folder in the voice folder. */
export const MOONSHINE_DIR = "moonshine-base";

/** `onnx`: the ONNX runtime for Node, by name or path; the one installed beside this package by default. */
export function moonshine(onnx = "onnxruntime-node"): HearingPart {
  let loaded: Promise<Hearer> | null = null;
  const at = (dir: string) => path.join(dir, MOONSHINE_DIR);
  return {
    name: "moonshine-base",
    label: "Moonshine base",
    about: "Quick, for captions",
    licence: "MIT",
    has: async ({ dir }) => {
      for (const f of HEAR_FILES) if (!(await has(path.join(at(dir), f)))) return false;
      return true;
    },
    bytes: 63_000_000,
    ready: async ({ dir, fetching, signal }) => {
      const missing: string[] = [];
      for (const f of HEAR_FILES) if (!(await has(path.join(at(dir), f)))) missing.push(f);
      if (missing.length) fetching();
      for (const f of missing)
        await fetchTo(HEAR_FROM + f, path.join(at(dir), f), undefined, signal);
    },
    warm: async ({ dir }) => {
      loaded ??= loadHearer(at(dir), onnx);
      await (
        await loaded
      )(new Float32Array(16_000));
    },
    hear: async (pcm, { dir, soFar }) => {
      loaded ??= loadHearer(at(dir), onnx);
      // Moonshine hears speech, not the quiet around it: given silence at either end it says nothing.
      const words = await (await loaded)(spoken(pcm));
      soFar?.(words);
      return words;
    },
  };
}

/**
 * The stretch of sound with speech in it, a little quiet kept at each end: from
 * the first to the last 20 ms that is well above the quietest the recording gets.
 */
export function spoken(pcm: Float32Array, rate = 16_000, keep = 0.35): Float32Array {
  const frame = Math.floor(rate / 50);
  const levels: number[] = [];
  for (let at = 0; at + frame <= pcm.length; at += frame) {
    let sum = 0;
    for (let i = at; i < at + frame; i++) sum += (pcm[i] ?? 0) ** 2;
    levels.push(Math.sqrt(sum / frame));
  }
  if (!levels.length) return pcm;
  const peak = Math.max(...levels);
  // Well under the loudest: a sentence's quiet last word is still part of it.
  const loud = Math.max(0.003, peak * 0.03);
  const first = levels.findIndex((l) => l > loud);
  const last = levels.findLastIndex((l) => l > loud);
  if (first < 0) return new Float32Array(0);
  const pad = Math.floor(rate * keep);
  return pcm.subarray(
    Math.max(0, first * frame - pad),
    Math.min(pcm.length, (last + 1) * frame + pad),
  );
}
