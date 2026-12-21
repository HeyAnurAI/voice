import { createRequire } from "node:module";
import { rm } from "node:fs/promises";
import path from "node:path";
import type * as Ort from "onnxruntime-node";
import { fetchTo, has } from "../fetch-to.ts";
import type { EndingPart } from "../parts.ts";
import { RATE } from "../../audio.ts";

/** Smart Turn v3.2, quantised for a processor: Pipecat's, at the commit it was read at (2026-12-20). */
export const FILE = "smart-turn-v3.2-cpu.onnx";
export const FROM =
  "https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/f766f81d3cfdf7737ac64aad813d91bbfd56bf93/";
export const SHA256 = "2bb026316b14a660486a75b1733cd3fbab8c2fd0314dc9af7be49f8cca967e4f";

/** It hears the last eight seconds of a turn, as Whisper's 80 log-mel bands every 10 ms. */
const WINDOW = 8 * RATE;
const N_FFT = 400;
const HOP = 160;
const BANDS = 80;
const FRAMES = WINDOW / HOP;
const BINS = N_FFT / 2 + 1;

/**
 * Smart Turn v3 (9 MB, BSD-2), on the ONNX runtime the app already has: whether a turn is
 * over by the sound of it, how the voice falls or hangs, which a pause's length can't say.
 * "Can you summarize…" held on a breath is not a turn yet; "what are the risks here?" is.
 */
/** `runtime`: the ONNX runtime for Node, by name or path; the one installed beside this package by default. */
export function smartTurn(options: { runtime?: string } = {}): EndingPart {
  const onnx = options.runtime ?? "onnxruntime-node";
  let session: Promise<Ort.InferenceSession> | null = null;
  const at = (dir: string) => path.join(dir, "smart-turn", FILE);
  return {
    name: "smart-turn-v3",
    label: "Smart Turn v3",
    about: "Hears when you've finished",
    licence: "BSD-2-Clause",
    has: ({ dir }) => has(at(dir)),
    bytes: 8_679_182,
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
      await fetchTo(FROM + FILE, at(dir), SHA256, signal);
    },
    warm: async ({ dir }) => {
      session ??= open(onnx, at(dir));
      await session;
    },
    finished: async (pcm, { dir }) => {
      const ort = createRequire(import.meta.url)(onnx) as typeof Ort;
      session ??= open(onnx, at(dir));
      const s = await session;
      const out = await s.run({
        input_features: new ort.Tensor("float32", turnFeatures(pcm), [1, BANDS, FRAMES]),
      });
      // The model gives a probability already (its sigmoid is inside).
      return (out.logits?.data as Float32Array | undefined)?.[0] ?? 0;
    },
  };
}

function open(onnx: string, file: string): Promise<Ort.InferenceSession> {
  const ort = createRequire(import.meta.url)(onnx) as typeof Ort;
  return ort.InferenceSession.create(file, {
    executionMode: "sequential",
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    graphOptimizationLevel: "all",
  });
}

/**
 * The turn as Smart Turn hears it, as Pipecat's own inference prepares it: its last eight
 * seconds, a short turn with silence in front, scaled to no mean and unit variance, then
 * Whisper's log-mel picture (80 bands by 800 frames, band by band).
 */
export function turnFeatures(pcm: Float32Array): Float32Array {
  const x = new Float64Array(WINDOW);
  const from = Math.max(0, pcm.length - WINDOW);
  x.set(pcm.subarray(from), WINDOW - (pcm.length - from));
  let mean = 0;
  for (const v of x) mean += v;
  mean /= WINDOW;
  let variance = 0;
  for (const v of x) variance += (v - mean) ** 2;
  const scale = 1 / Math.sqrt(variance / WINDOW + 1e-7);
  // Frames are centred: the window is mirrored by half a frame at each end.
  const half = N_FFT / 2;
  const padded = new Float64Array(WINDOW + N_FFT);
  for (let i = 0; i < WINDOW; i++) padded[half + i] = ((x[i] ?? 0) - mean) * scale;
  for (let i = 0; i < half; i++) {
    padded[half - 1 - i] = padded[half + 1 + i] ?? 0;
    padded[half + WINDOW + i] = padded[half + WINDOW - 2 - i] ?? 0;
  }
  const logs = new Float64Array(BANDS * FRAMES);
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const outRe = new Float64Array(N_FFT);
  const outIm = new Float64Array(N_FFT);
  const power = new Float64Array(BINS);
  let top = -Infinity;
  for (let t = 0; t < FRAMES; t++) {
    for (let n = 0; n < N_FFT; n++) re[n] = (padded[t * HOP + n] ?? 0) * (HANN[n] ?? 0);
    im.fill(0);
    fft(N_FFT, re, im, 0, 1, outRe, outIm, 0);
    for (let k = 0; k < BINS; k++) power[k] = (outRe[k] ?? 0) ** 2 + (outIm[k] ?? 0) ** 2;
    for (let b = 0; b < BANDS; b++) {
      const { start, weights } = MEL[b] as Band;
      let sum = 0;
      for (let k = 0; k < weights.length; k++) sum += (weights[k] ?? 0) * (power[start + k] ?? 0);
      const v = Math.log10(Math.max(sum, 1e-10));
      logs[b * FRAMES + t] = v;
      if (v > top) top = v;
    }
  }
  const out = new Float32Array(BANDS * FRAMES);
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(logs[i] ?? 0, top - 8) + 4) / 4;
  return out;
}

/** A periodic Hann window of 400, as Whisper's. */
const HANN = Float64Array.from(
  { length: N_FFT },
  (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N_FFT),
);

type Band = { start: number; weights: Float64Array };
/** Whisper's 80 mel bands (Slaney's scale and areas) over the 201 bins of a 400-point spectrum. */
const MEL: Band[] = (() => {
  const toMel = (hz: number) =>
    hz < 1000 ? (3 * hz) / 200 : 15 + (27 * Math.log(hz / 1000)) / Math.log(6.4);
  const toHz = (mel: number) =>
    mel < 15 ? (200 * mel) / 3 : 1000 * Math.exp((Math.log(6.4) * (mel - 15)) / 27);
  const top = toMel(RATE / 2);
  const edges = Array.from({ length: BANDS + 2 }, (_, i) => toHz((top * i) / (BANDS + 1)));
  return Array.from({ length: BANDS }, (_, b) => {
    const [lo, mid, hi] = [edges[b] ?? 0, edges[b + 1] ?? 0, edges[b + 2] ?? 0];
    const area = 2 / (hi - lo);
    const all = Array.from({ length: BINS }, (_, k) => {
      const f = (k * RATE) / N_FFT;
      return Math.max(0, Math.min((f - lo) / (mid - lo), (hi - f) / (hi - mid))) * area;
    });
    const start = all.findIndex((w) => w > 0);
    const end = all.findLastIndex((w) => w > 0);
    return start < 0
      ? { start: 0, weights: new Float64Array(0) }
      : { start, weights: Float64Array.from(all.slice(start, end + 1)) };
  });
})();

/** e^(-2πik/400), for each k. */
const COS = Float64Array.from({ length: N_FFT }, (_, k) => Math.cos((2 * Math.PI * k) / N_FFT));
const SIN = Float64Array.from({ length: N_FFT }, (_, k) => -Math.sin((2 * Math.PI * k) / N_FFT));
const SCRATCH = new Map<number, [Float64Array, Float64Array]>();

/**
 * A Fourier transform of `n` points (400 is 2⁴·5²: no power of two), split by its smallest
 * factor each time: `n` of the input from `off`, every `stride`th, into `out` from `outOff`.
 */
function fft(
  n: number,
  re: Float64Array,
  im: Float64Array,
  off: number,
  stride: number,
  outRe: Float64Array,
  outIm: Float64Array,
  outOff: number,
): void {
  if (n === 1) {
    outRe[outOff] = re[off] ?? 0;
    outIm[outOff] = im[off] ?? 0;
    return;
  }
  const p = n % 2 === 0 ? 2 : n % 5 === 0 ? 5 : n;
  const m = n / p;
  for (let r = 0; r < p; r++)
    fft(m, re, im, off + r * stride, stride * p, outRe, outIm, outOff + r * m);
  let scratch = SCRATCH.get(n);
  if (!scratch) SCRATCH.set(n, (scratch = [new Float64Array(n), new Float64Array(n)]));
  const [tRe, tIm] = scratch;
  const step = N_FFT / n;
  for (let k = 0; k < m; k++)
    for (let q = 0; q < p; q++) {
      const j = k + m * q;
      let sr = 0;
      let si = 0;
      for (let r = 0; r < p; r++) {
        const w = ((r * j) % n) * step;
        const c = COS[w] ?? 0;
        const s = SIN[w] ?? 0;
        const yr = outRe[outOff + r * m + k] ?? 0;
        const yi = outIm[outOff + r * m + k] ?? 0;
        sr += yr * c - yi * s;
        si += yr * s + yi * c;
      }
      tRe[j] = sr;
      tIm[j] = si;
    }
  outRe.set(tRe, outOff);
  outIm.set(tIm, outOff);
}
