import { readWav } from "./wav.ts";

/**
 * A sentence's sound while it is still being made: its pieces so far, read ahead of the
 * playing, so whoever plays it only looks at what has come.
 */
export type Coming = {
  /** Samples a second, the same for every piece. */
  readonly rate: number;
  readonly pieces: readonly Float32Array[];
  /** Every piece is here. */
  readonly done: boolean;
  /** How long it is, in ms: the length expected until every piece is here, then its own. */
  readonly ms: number;
  /** Told each time a piece comes, and when the last has. */
  changed: (() => void) | null;
};

/** Quieter than this (RMS) is the silence a voice leaves after its words. */
const QUIET = 0.005;

/** Where the sound's last voice ends, to 10 ms; 0 when it is all quiet. */
function voiceEnd(sound: Float32Array, rate: number): number {
  const step = Math.round(rate / 100);
  for (let to = sound.length; to > 0; to -= step) {
    const from = Math.max(0, to - step);
    let sum = 0;
    for (let i = from; i < to; i++) sum += (sound[i] ?? 0) ** 2;
    if (Math.sqrt(sum / (to - from)) > QUIET) return to;
  }
  return 0;
}

export type ComingOptions = {
  /** About how long it will be. */
  ms: number;
  /** The most silence to leave after its last word, in ms; all there is when left out. */
  tail?: number;
};

/** The sound in these WAVs, given once the first of them is here; null when there is none. */
export async function coming(
  wavs: AsyncIterable<ArrayBuffer>,
  { ms, tail }: ComingOptions,
): Promise<Coming | null> {
  const from = wavs[Symbol.asyncIterator]();
  const next = async () => {
    const wav = await from.next();
    if (wav.done) return null;
    const { pcm, rate } = readWav(new Uint8Array(wav.value));
    return { sound: Float32Array.from(pcm, (v) => v / 32768), rate };
  };
  const first = await next();
  if (!first) return null;
  const { rate } = first;
  const pieces: Float32Array[] = [];
  let made = 0;
  const give = (sound: Float32Array) => {
    if (!sound.length) return;
    pieces.push(sound);
    made += sound.length;
  };
  // The quiet after a word waits until more is said: it is a pause then, and else the end.
  let held: Float32Array[] = [];
  let spoke = false;
  const add = (sound: Float32Array) => {
    const end = tail === undefined ? sound.length : voiceEnd(sound, rate);
    spoke ||= end > 0;
    if (!spoke) {
      give(sound);
      return;
    }
    if (end > 0) {
      held.forEach(give);
      held = [];
    }
    give(sound.subarray(0, end));
    if (end < sound.length) held.push(sound.subarray(end));
  };
  add(first.sound);
  const sound = {
    rate,
    pieces,
    done: false,
    get ms() {
      const here = (made / rate) * 1000;
      return this.done ? here : Math.max(ms, here);
    },
    changed: null as (() => void) | null,
  };
  void (async () => {
    try {
      for (let piece = await next(); piece; piece = await next()) {
        add(piece.sound);
        sound.changed?.();
      }
    } catch {
      // It stopped being made: what came is said.
    }
    let left = Math.round(((tail ?? 0) / 1000) * rate);
    for (const quiet of held) {
      give(quiet.subarray(0, left));
      left = Math.max(0, left - quiet.length);
    }
    sound.done = true;
    sound.changed?.();
  })();
  return sound;
}
