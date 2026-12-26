import { Worker } from "node:worker_threads";
import { wavOf } from "../wavs.ts";

/** What the kept voice is loaded from: its makers' WebAssembly build, and the model's files. */
export type KeptFiles = {
  js: string;
  wasm: string;
  weights: string;
  tokenizer: string;
  config: string;
  /** The voice to load with: any will do, but its first sentence then comes sooner. */
  voice: string;
};

/**
 * How many times faster than it is said speech must be made for it to be played as it is made:
 * under this, a busy moment would be heard as a gap, and the runner's whole WAV is surer.
 */
const LEAST_PACE = 2.5;

/**
 * The thread that keeps the model. Written out here, not a file of its own, so an app's bundler
 * has nothing to find. Speech comes in frames of 80 ms: two first, so it starts at once, then
 * more at a time.
 */
const THREAD = `
const { parentPort, workerData: files } = require("node:worker_threads");
const { readFileSync, statSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
console.log = () => {};
const SEED = 4242424242424242n;
const voices = new Map();
let model;
// A file made again in the same place is another voice.
function voiceOf(file) {
  const key = file + ":" + statSync(file).mtimeMs;
  if (!voices.has(key)) voices.set(key, model.add_voice(new Uint8Array(readFileSync(file))));
  return voices.get(key);
}
async function make(voice, text, frame) {
  model.start_generation(voice, text, 0.3, SEED);
  while (model.next_chunk() !== undefined)
    for (let f; (f = await model.generation_step()); ) if (frame(f) === false) return model.stop_generation();
}
async function load() {
  const wasm = await import(pathToFileURL(files.js).href);
  wasm.initSync({ module: readFileSync(files.wasm) });
  const read = (f) => new Uint8Array(readFileSync(f));
  model = await wasm.Model.load(read(files.weights), read(files.tokenizer), read(files.config), "q8", "en", undefined, undefined, "cpu");
  const voice = voiceOf(files.voice);
  // Its pace, the second time: the first also compiles it.
  let took = 0;
  for (let run = 0; run < 2; run++) {
    const from = performance.now();
    let frames = 0;
    await make(voice, "Ready when you are, one moment.", () => ++frames < 12);
    took = (performance.now() - from) / Math.max(1, frames);
  }
  parentPort.postMessage({ pace: 80 / took });
}
async function say({ text, voice }) {
  let held = [];
  let want = 2;
  const give = () => {
    const pcm = new Int16Array(held.reduce((n, f) => n + f.length, 0));
    let at = 0;
    for (const f of held) for (const v of f) pcm[at++] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
    held = [];
    want = Math.min(8, want * 2);
    if (pcm.length) parentPort.postMessage({ pcm, rate: model.sample_rate() }, [pcm.buffer]);
  };
  await make(voiceOf(voice), text, (f) => { held.push(f); if (held.length >= want) give(); });
  give();
  parentPort.postMessage({ end: true });
}
const failed = (e) => parentPort.postMessage({ error: String((e && e.message) || e) });
parentPort.on("message", (m) => void say(m).catch(failed));
load().catch(failed);
`;

type Told = { pace?: number; pcm?: Int16Array; rate?: number; end?: true; error?: string };

/**
 * Phonon kept loaded between sentences, in a thread of its own: the runner starts afresh for
 * each, about 0.1 s before any sound, and gives it only whole. This gives the first of it in
 * about 20 ms and the rest as it is made. One text at a time; the same model, seed and version
 * as the runner, so it is the same voice.
 */
export class KeptPhonon {
  private readonly worker: Worker;
  private told: ((m: Told) => void) | null = null;
  private gone = false;

  private constructor(files: KeptFiles) {
    this.worker = new Worker(THREAD, { eval: true, workerData: files });
    this.worker.on("message", (m: Told) => this.told?.(m));
    const over = (why: string) => {
      this.gone = true;
      this.told?.({ error: why });
    };
    this.worker.on("error", (e) => {
      over(e instanceof Error ? e.message : String(e));
    });
    this.worker.on("exit", () => {
      over("Phonon was closed.");
    });
    // Waiting for a text never keeps the app from ending; making one does.
    this.worker.unref();
  }

  /** Loaded; null where it can't be, or isn't quick enough: the runner does it all. */
  static async load(files: KeptFiles): Promise<KeptPhonon | null> {
    const kept = new KeptPhonon(files);
    const { pace = 0, error } = await kept.next();
    kept.told = null;
    if (error !== undefined) console.warn("Voice couldn't keep Phonon loaded:", error);
    if (pace >= LEAST_PACE) return kept;
    await kept.close();
    return null;
  }

  private next(): Promise<Told> {
    this.worker.ref();
    return new Promise<Told>((resolve) => {
      this.told = resolve;
    }).finally(() => {
      this.worker.unref();
    });
  }

  /**
   * The text in the voice at `voice`, a WAV at a time as it is made. False when none of it was
   * said (busy with another, or it couldn't): the runner can say it instead.
   */
  async speak(text: string, voice: string, piece: (wav: Uint8Array) => void): Promise<boolean> {
    if (this.gone || this.told) return false;
    let some = false;
    this.worker.ref();
    try {
      await new Promise<void>((resolve, reject) => {
        this.told = ({ pcm, rate, end, error }) => {
          if (error !== undefined) reject(new Error(error));
          else if (end) resolve();
          else if (pcm && rate) {
            some = true;
            piece(wavOf(pcm, rate));
          }
        };
        this.worker.postMessage({ text, voice });
      });
      return some;
    } catch (e) {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- set as pieces come
      if (some) throw e;
      return false;
    } finally {
      this.told = null;
      this.worker.unref();
    }
  }

  async close(): Promise<void> {
    this.gone = true;
    await this.worker.terminate();
  }
}
