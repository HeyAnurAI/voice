import { VOICED } from "./audio.ts";

/**
 * What the voice detector has said of the open microphone, kept by when each
 * 32 ms was captured, not when its answer came: answers come late while words
 * are being heard, and a late "voice" must not pass for a voice now.
 */
/** Without an answer for this long, the detector isn't answering: loudness decides. */
const ANSWERING_MS = 600;

export class Heard {
  private voiced: number[] = [];
  /** Up to when the sound has been judged, when a voice was last in it, and when an answer last came. */
  private to = 0;
  private last = 0;
  private answered = 0;

  /** An answer: how sure each frame is a voice, and when each was captured. */
  add(captured: readonly number[], sure: readonly number[], now: number): void {
    this.answered = now;
    sure.forEach((p, i) => {
      const at = captured[i] ?? now;
      this.to = Math.max(this.to, at);
      if (p < VOICED) return;
      this.voiced.push(at);
      this.last = Math.max(this.last, at);
    });
    this.voiced = this.voiced.filter((t) => t > this.to - 2000);
  }

  clear(): void {
    this.voiced = [];
    this.to = this.last = this.answered = 0;
  }

  answering(now: number, within = ANSWERING_MS): boolean {
    return now - this.answered < within;
  }

  /** Someone has begun to speak: an eighth of a second of voice in the last half. A click isn't. */
  begun(now: number): boolean {
    return this.voiced.filter((t) => t > now - 500).length >= 4;
  }

  /** When a voice was last captured; 0 when none has been. */
  get lastVoice(): number {
    return this.last;
  }

  /** A voice was captured within `ms` of now. */
  voiceWithin(now: number, ms: number): boolean {
    return now - this.last < ms;
  }

  /**
   * How long the sound judged since `since` has gone without a voice: sound that is loud and
   * nobody's. Nothing judged since then is no time at all, not a long silence.
   */
  voiceless(since = 0): number {
    return this.to - Math.max(this.last, since);
  }
}
