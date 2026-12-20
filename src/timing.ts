/**
 * Where a voice turn's time went, from the person's last word to the reply's first:
 * each stage is marked once as it is reached, and the turn is one line in the
 * console (`[voice] turn …`). Read these before changing a wait or a model.
 */
export type Stage =
  /** The sound dropped. */
  | "quiet"
  /** The pause was long enough: the turn ended. */
  | "ended"
  /** Its words are known. */
  | "heard"
  /** Sent to the agent. */
  | "asked"
  /** The agent's first step, and its first words. */
  | "tool"
  | "text"
  /** A whole sentence to say, and its sound starting. */
  | "sentence"
  | "sound";

/** A turn in milliseconds: the whole, and each stage that was reached. */
export type TurnNumbers = {
  ms: number;
  /** Whether the agent was asked, or the app answered at once. */
  asked: boolean;
  pause_ms?: number;
  hear_ms?: number;
  to_agent_ms?: number;
  agent_ms?: number;
  first_words_ms?: number;
  voice_ms?: number;
};

const secs = (ms: number) => (ms / 1000).toFixed(1);

export class TurnTiming {
  private at: Partial<Record<Stage, number>> = {};

  /** A new turn: nothing reached yet. */
  begin(): void {
    this.at = {};
  }

  /** The first time a stage is reached counts; later ones don't move it. */
  mark(stage: Stage, now: number): void {
    this.at[stage] ??= now;
  }

  has(stage: Stage): boolean {
    return this.at[stage] !== undefined;
  }

  /** The turn in milliseconds, for an app's analytics; null until its sound has begun. */
  numbers(): TurnNumbers | null {
    const t = this.at;
    const from = t.quiet ?? t.ended;
    if (from === undefined || t.sound === undefined) return null;
    const ms = (a?: number, b?: number) =>
      a !== undefined && b !== undefined ? Math.max(0, Math.round(b - a)) : undefined;
    const asked = t.asked !== undefined;
    const parts = {
      pause_ms: ms(t.quiet, t.ended),
      hear_ms: ms(t.ended, t.heard),
      to_agent_ms: asked ? ms(t.heard, t.asked) : undefined,
      agent_ms: asked ? ms(t.asked, t.sentence) : ms(t.heard, t.sentence),
      first_words_ms: asked ? ms(t.asked, t.text) : undefined,
      voice_ms: ms(t.sentence, t.sound),
    };
    const kept = Object.fromEntries(Object.entries(parts).filter(([, v]) => v !== undefined));
    return { ms: ms(from, t.sound) ?? 0, asked, ...kept };
  }

  /** The turn as one line; null until its sound has begun. */
  line(): string | null {
    const t = this.at;
    const from = t.quiet ?? t.ended;
    if (from === undefined || t.sound === undefined) return null;
    const parts: string[] = [];
    const span = (name: string, a?: number, b?: number) => {
      if (a !== undefined && b !== undefined) parts.push(`${name} ${secs(b - a)}`);
    };
    span("pause", t.quiet, t.ended);
    span("hearing", t.ended, t.heard);
    if (t.asked !== undefined) {
      span("to agent", t.heard, t.asked);
      span("agent", t.asked, t.sentence);
      if (t.tool !== undefined) parts.push(`(step at ${secs(t.tool - t.asked)})`);
      if (t.text !== undefined) parts.push(`(words at ${secs(t.text - t.asked)})`);
    } else span("doing", t.heard, t.sentence);
    span("voice", t.sentence, t.sound);
    return `[voice] turn ${secs(t.sound - from)}s: ${parts.join(" · ")}`;
  }
}
