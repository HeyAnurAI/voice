import { RATE } from "../audio.ts";
import type { DetectingPart, EndingPart, Listener } from "./parts.ts";

/** How much of it is kept for telling whether a turn is over: Smart Turn hears eight seconds. */
const KEPT = 8 * RATE;

/** The engine's parts a microphone is given to, as they are now; null while one isn't ready. */
export type MicrophoneParts = () => {
  dir: string;
  /** Moved on each time the engine lets go of its models: what was heard before is forgotten. */
  run: number;
  detect: DetectingPart | null;
  ending: EndingPart | null;
};

/**
 * One open microphone as the engine follows it: what the voice detector remembers of it, and its
 * last eight seconds. Each conversation on an engine has its own (`VoiceEngine.microphone`); the
 * models behind them are shared.
 */
export class Microphone {
  private readonly parts: MicrophoneParts;
  private readonly kept = new Float32Array(KEPT);
  private keptFor = 0;
  /** Its listener, kept while its sound keeps coming, and the detector it is of. */
  private live: { of: DetectingPart; listen: Listener } | null = null;

  private run: number;

  constructor(parts: MicrophoneParts) {
    this.parts = parts;
    this.run = parts().run;
  }

  private now() {
    const now = this.parts();
    if (now.run !== this.run) {
      this.run = now.run;
      this.keptFor = 0;
      this.live = null;
    }
    return now;
  }

  /**
   * How sure each 32 ms of its sound is a voice; null when that can't be told.
   * `fresh` is a microphone just opened: nothing heard before belongs to it.
   */
  async listen(
    pcm: Float32Array,
    { fresh = false }: { fresh?: boolean } = {},
  ): Promise<number[] | null> {
    const { detect, dir } = this.now();
    this.keep(pcm, fresh);
    if (!detect) return null;
    if (fresh || this.live?.of !== detect)
      this.live = { of: detect, listen: detect.listener({ dir }) };
    return this.live.listen(pcm).catch(() => null);
  }

  /** Its sound kept, for `finished`: the last eight seconds of it. */
  private keep(pcm: Float32Array, fresh: boolean): void {
    if (fresh) this.keptFor = 0;
    const take = pcm.subarray(Math.max(0, pcm.length - KEPT));
    this.kept.copyWithin(0, take.length);
    this.kept.set(take, KEPT - take.length);
    this.keptFor = Math.min(KEPT, this.keptFor + take.length);
  }

  /**
   * How sure it is (0 to 1) that the person has finished, by the last `ms` of its sound as
   * `listen` was given it: the turn so far. Null when that can't be told.
   */
  async finished({ ms }: { ms: number }): Promise<number | null> {
    const { ending, dir } = this.now();
    if (!ending || this.keptFor === 0) return null;
    const take = Math.min(this.keptFor, Math.max(0, Math.round((ms / 1000) * RATE)));
    if (!take) return null;
    return ending.finished(this.kept.slice(KEPT - take), { dir }).catch(() => null);
  }
}
