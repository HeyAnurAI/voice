import path from "node:path";
import { rm } from "node:fs/promises";
import { countHere, fetchTo, has } from "../fetch-to.ts";
import { loadHearer, type Hearer } from "./moonshine-model.ts";
import type { HearingPart } from "../parts.ts";
import { RATE } from "../../audio.ts";

/** Moonshine base, 8-bit: its two models and its tokenizer. */
/** Moonshine's files at one revision, each checked against what its makers published there. */
export const HEAR_FILES = [
  {
    name: "onnx/encoder_model_quantized.onnx",
    sha256: "1dd9ab0a7f987113d30affcba5a068d11c8f90fa0223caa3e491ade431ad9751",
  },
  {
    name: "onnx/decoder_model_merged_quantized.onnx",
    sha256: "cc9f3cd6698a369c6008b41aa60aa3fb3322e7f03c9bdf19d8e6b7200afca4f3",
  },
  {
    name: "tokenizer.json",
    sha256: "7b913404bdd039af4756783218af4440bc07fb7d6d8258d677e34f95b3ec416f",
  },
  {
    name: "tokenizer_config.json",
    sha256: "edaee394565d428ea98a663ae7209cdcfeefc5585c42d7a570ff7c986df2cd15",
  },
] as const;
export const HEAR_FROM =
  "https://huggingface.co/onnx-community/moonshine-base-ONNX/resolve/b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad/";

/**
 * Moonshine base (63 MB, MIT), on the ONNX runtime the app already has. It
 * hears a whole stretch at once, so `soFar` is told once, at the end.
 */
/** Moonshine's folder in the voice folder. */
export const MOONSHINE_DIR = "moonshine-base";

/** `runtime`: the ONNX runtime for Node, by name or path; the one installed beside this package by default. */
export function moonshine(options: { runtime?: string } = {}): HearingPart {
  const onnx = options.runtime ?? "onnxruntime-node";
  let loaded: Promise<Hearer> | null = null;
  const at = (dir: string) => path.join(dir, MOONSHINE_DIR);
  return {
    name: "moonshine-base",
    label: "Moonshine base",
    about: "Quick, for captions",
    licence: "MIT",
    has: async ({ dir }) => {
      for (const f of HEAR_FILES) if (!(await has(path.join(at(dir), f.name)))) return false;
      return true;
    },
    bytes: 66_909_422,
    remove: async ({ dir }) => {
      await rm(at(dir), { recursive: true, force: true });
    },
    close: async () => {
      const was = loaded;
      loaded = null;
      await (await was?.catch(() => null))?.release();
    },
    ready: async ({ dir, fetching, signal }) => {
      const missing = [];
      for (const f of HEAR_FILES)
        if (await has(path.join(at(dir), f.name))) await countHere(path.join(at(dir), f.name));
        else missing.push(f);
      if (missing.length) fetching();
      for (const f of missing)
        await fetchTo(HEAR_FROM + f.name, path.join(at(dir), f.name), f.sha256, signal);
    },
    warm: async ({ dir }) => {
      loaded ??= loadHearer(at(dir), onnx);
      await (
        await loaded
      )(new Float32Array(RATE));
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
export function spoken(pcm: Float32Array, rate = RATE, keep = 0.35): Float32Array {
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
