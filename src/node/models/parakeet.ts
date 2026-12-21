import { readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type * as Ort from "onnxruntime-node";
import { countHere, fetchTo, has } from "../fetch-to.ts";
import { spoken } from "./moonshine.ts";
import type { HearingPart } from "../parts.ts";
import { RATE } from "../../audio.ts";

/** Parakeet TDT 0.6B v3, 8-bit: the model a turn is acted on (hear-parakeet.ts), at one revision, each file checked. */
const TURN_DIR = "parakeet-tdt-0.6b-v3";
export const TURN_FILES = [
  {
    name: "encoder-model.int8.onnx",
    sha256: "6139d2fa7e1b086097b277c7149725edbab89cc7c7ae64b23c741be4055aff09",
  },
  {
    name: "decoder_joint-model.int8.onnx",
    sha256: "eea7483ee3d1a30375daedc8ed83e3960c91b098812127a0d99d1c8977667a70",
  },
  {
    name: "vocab.txt",
    sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
  },
] as const;
export const TURN_FROM =
  "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/676e7dfc730a954fba4463b3c03611ab513fa273/";

const N_FFT = 512;
const WIN = 400;
const HOP = 160;
const MELS = 128;
const BINS = N_FFT / 2 + 1;
/** Most word-pieces one step of the sound may give before the next is looked at. */
const MOST_PER_STEP = 10;

const hzToMel = (f: number) =>
  f < 1000 ? f / (200 / 3) : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27);
const melToHz = (m: number) =>
  m < 15 ? (200 / 3) * m : 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15));

/** NeMo's 128 mel bands (librosa's, Slaney-scaled) over the 257 bins of a 512-point spectrum. */
export const FILTERS = Array.from({ length: MELS }, (_, m) => {
  const at = (i: number) => melToHz((hzToMel(RATE / 2) * i) / (MELS + 1));
  const [lo, mid, hi] = [at(m), at(m + 1), at(m + 2)];
  const w = new Float64Array(BINS);
  for (let k = 0; k < BINS; k++) {
    const f = (k * RATE) / N_FFT;
    w[k] = Math.max(0, Math.min((f - lo) / (mid - lo), (hi - f) / (hi - mid))) * (2 / (hi - lo));
  }
  return w;
});
/** A symmetric Hann window of 400, centred in the 512. */
const WINDOW = Float64Array.from({ length: N_FFT }, (_, n) => {
  const i = n - (N_FFT - WIN) / 2;
  return i < 0 || i >= WIN ? 0 : 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1));
});
const REV = Uint16Array.from({ length: N_FFT }, (_, i) => {
  let r = 0;
  for (let b = 1, x = i; b < N_FFT; b <<= 1, x >>= 1) r = (r << 1) | (x & 1);
  return r;
});

/** The power spectrum of one frame, in place: radix-2, 512 points. */
function power(re: Float64Array, im: Float64Array, out: Float64Array): void {
  for (let i = 0; i < N_FFT; i++) {
    const j = REV[i] ?? 0;
    if (j > i) [re[i], re[j]] = [re[j] ?? 0, re[i] ?? 0];
  }
  im.fill(0);
  for (let size = 2; size <= N_FFT; size <<= 1) {
    const step = (-2 * Math.PI) / size;
    for (let start = 0; start < N_FFT; start += size)
      for (let k = 0; k < size / 2; k++) {
        const c = Math.cos(step * k);
        const s = Math.sin(step * k);
        const a = start + k;
        const b = a + size / 2;
        const tr = (re[b] ?? 0) * c - (im[b] ?? 0) * s;
        const ti = (re[b] ?? 0) * s + (im[b] ?? 0) * c;
        re[b] = (re[a] ?? 0) - tr;
        im[b] = (im[a] ?? 0) - ti;
        re[a] = (re[a] ?? 0) + tr;
        im[a] = (im[a] ?? 0) + ti;
      }
  }
  for (let k = 0; k < BINS; k++) out[k] = (re[k] ?? 0) ** 2 + (im[k] ?? 0) ** 2;
}

/**
 * Sound as Parakeet takes it (NeMo's preprocessor): 128 log-mel bands by one frame per
 * 10 ms, each band set to mean 0 and spread 1 over the frames with sound.
 */
export function features(pcm: Float32Array): { data: Float32Array; frames: number; valid: number } {
  const len = pcm.length;
  const frames = Math.floor(len / HOP) + 1;
  const valid = Math.floor(len / HOP);
  // Pre-emphasis, then 256 of nothing either side so the frames are centred.
  const x = new Float64Array(len + N_FFT);
  for (let i = 0; i < len; i++)
    x[i + N_FFT / 2] = (pcm[i] ?? 0) - 0.97 * (i > 0 ? (pcm[i - 1] ?? 0) : 0);
  const log = new Float64Array(MELS * frames);
  const re = new Float64Array(N_FFT);
  const im = new Float64Array(N_FFT);
  const pw = new Float64Array(BINS);
  for (let t = 0; t < frames; t++) {
    for (let n = 0; n < N_FFT; n++) re[n] = (x[t * HOP + n] ?? 0) * (WINDOW[n] ?? 0);
    power(re, im, pw);
    for (let m = 0; m < MELS; m++) {
      const w = FILTERS[m] ?? new Float64Array(BINS);
      let sum = 0;
      for (let k = 0; k < BINS; k++) sum += (w[k] ?? 0) * (pw[k] ?? 0);
      log[m * frames + t] = Math.log(sum + 2 ** -24);
    }
  }
  const data = new Float32Array(MELS * frames);
  if (valid < 2) return { data, frames, valid };
  for (let m = 0; m < MELS; m++) {
    const o = m * frames;
    let mean = 0;
    for (let t = 0; t < valid; t++) mean += log[o + t] ?? 0;
    mean /= valid;
    let v = 0;
    for (let t = 0; t < valid; t++) v += ((log[o + t] ?? 0) - mean) ** 2;
    const sd = Math.sqrt(v / (valid - 1)) + 1e-5;
    for (let t = 0; t < valid; t++) data[o + t] = ((log[o + t] ?? 0) - mean) / sd;
  }
  return { data, frames, valid };
}

/**
 * Parakeet TDT's greedy decode: at each step of the sound the joint gives a word-piece
 * (or blank) and how many steps to move on. `joint` is one run of the model.
 */
export async function decode(
  steps: number,
  blank: number,
  joint: (t: number, last: number) => Promise<{ token: number; skip: number; keep: () => void }>,
): Promise<number[]> {
  const ids: number[] = [];
  let t = 0;
  let emitted = 0;
  while (t < steps) {
    const { token, skip, keep } = await joint(t, ids.at(-1) ?? blank);
    if (token !== blank) {
      keep();
      ids.push(token);
      emitted++;
    }
    if (skip > 0) {
      t += skip;
      emitted = 0;
    } else if (token === blank || emitted === MOST_PER_STEP) {
      t++;
      emitted = 0;
    }
  }
  return ids;
}

const argmax = (a: Float32Array, from: number, to: number) => {
  let best = from;
  for (let i = from + 1; i < to; i++) if ((a[i] ?? -Infinity) > (a[best] ?? -Infinity)) best = i;
  return best - from;
};

type Loaded = ((pcm: Float32Array) => Promise<string>) & { release: () => Promise<void> };

async function load(dir: string, onnx: string): Promise<Loaded> {
  const ort = createRequire(import.meta.url)(onnx) as typeof Ort;
  const opts = { intraOpNumThreads: 4, interOpNumThreads: 1 };
  const [enc, dec, vocabText] = await Promise.all([
    ort.InferenceSession.create(path.join(dir, "encoder-model.int8.onnx"), opts),
    ort.InferenceSession.create(path.join(dir, "decoder_joint-model.int8.onnx"), opts),
    readFile(path.join(dir, "vocab.txt"), "utf8"),
  ]);
  const vocab: string[] = [];
  for (const line of vocabText.split("\n")) {
    const at = line.lastIndexOf(" ");
    if (at > 0) vocab[Number(line.slice(at + 1))] = line.slice(0, at).replaceAll("▁", " ");
  }
  const blank = vocab.indexOf("<blk>");
  const size = vocab.length;
  const meta = dec.inputMetadata as readonly { name: string; shape?: readonly unknown[] }[];
  const stateShape = (name: string) => {
    const s = meta.find((m) => m.name === name)?.shape ?? [2, 1, 640];
    return s.map((x, i) => (typeof x === "number" ? x : i === 1 ? 1 : 0));
  };
  const zeros = (name: string) => {
    const shape = stateShape(name);
    return new ort.Tensor("float32", new Float32Array(shape.reduce((a, b) => a * b, 1)), shape);
  };

  const hear = async (pcm: Float32Array): Promise<string> => {
    const f = features(pcm);
    const out = await enc.run({
      audio_signal: new ort.Tensor("float32", f.data, [1, MELS, f.frames]),
      length: new ort.Tensor("int64", BigInt64Array.from([BigInt(f.valid)]), [1]),
    });
    const heard = out.outputs;
    if (!heard) return "";
    const [, dim = 1024, steps = 0] = heard.dims;
    const all = heard.data as Float32Array;
    // 8-bit models can say a little more sound than there is: never past what was given.
    const n = Math.min(
      steps,
      Number((out.encoded_lengths?.data as BigInt64Array | undefined)?.[0] ?? steps),
    );
    let s1: Ort.Tensor = zeros("input_states_1");
    let s2: Ort.Tensor = zeros("input_states_2");
    const frame = new Float32Array(dim);
    const ids = await decode(n, blank, async (t, last) => {
      for (let d = 0; d < dim; d++) frame[d] = all[d * steps + t] ?? 0;
      const r = await dec.run({
        encoder_outputs: new ort.Tensor("float32", frame.slice(), [1, dim, 1]),
        targets: new ort.Tensor("int32", Int32Array.from([last]), [1, 1]),
        target_length: new ort.Tensor("int32", Int32Array.from([1]), [1]),
        input_states_1: s1,
        input_states_2: s2,
      });
      const logits = r.outputs?.data as Float32Array;
      return {
        token: argmax(logits, 0, size),
        skip: argmax(logits, size, logits.length),
        keep: () => {
          if (r.output_states_1 && r.output_states_2)
            [s1, s2] = [r.output_states_1, r.output_states_2];
        },
      };
    });
    return ids
      .map((i) => vocab[i] ?? "")
      .join("")
      .trim();
  };
  return Object.assign(hear, {
    release: async () => {
      await enc.release();
      await dec.release();
    },
  });
}

/**
 * Parakeet TDT 0.6B v3 (NVIDIA, CC-BY-4.0), 8-bit, on the ONNX runtime the app already
 * has: what a turn is acted on. Chosen over Whisper small on the founder's forty lines
 * (2026-12-15): as right or better where they differed ("meant", "timeline", "under
 * load"), and a turn in about 0.15 s where Whisper took 2.4 s on the same Mac.
 */
/** `runtime`: the ONNX runtime for Node, by name or path; the one installed beside this package by default. */
export function parakeet(options: { runtime?: string } = {}): HearingPart {
  const onnx = options.runtime ?? "onnxruntime-node";
  let loaded: Promise<Loaded> | null = null;
  const at = (dir: string) => path.join(dir, TURN_DIR);
  return {
    name: "parakeet-tdt-0.6b-v3",
    label: "Parakeet TDT 0.6B",
    about: "Surest, for the turn",
    licence: "CC-BY-4.0",
    has: async ({ dir }) => {
      for (const f of TURN_FILES) if (!(await has(path.join(at(dir), f.name)))) return false;
      return true;
    },
    bytes: 670_000_000,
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
      for (const f of TURN_FILES)
        if (await has(path.join(at(dir), f.name))) await countHere(path.join(at(dir), f.name));
        else missing.push(f);
      if (missing.length) fetching();
      for (const f of missing)
        await fetchTo(TURN_FROM + f.name, path.join(at(dir), f.name), f.sha256, signal);
    },
    warm: async ({ dir }) => {
      loaded ??= load(at(dir), onnx);
      // A second of nothing, heard once: the first run is the slow one.
      await (
        await loaded
      )(new Float32Array(RATE));
    },
    hear: async (pcm, { dir, soFar }) => {
      // Given only quiet, a model makes words up: nothing said is nothing heard.
      if (spoken(pcm).length < RATE / 5) return "";
      loaded ??= load(at(dir), onnx);
      // Its speech and half a second either side: wrapped in seconds of quiet, a lone "No" or
      // "Okay" came back empty (founder's forty, 2026-12-15).
      const words = await (await loaded)(spoken(pcm, RATE, 0.5));
      soFar?.(words);
      return words;
    },
  };
}
