/**
 * When a turn is over: the timings that end it, shared by the conversation and the replay that
 * measures it (scripts/turn-bench.ts), and the rule that weighs the pause, the words and the sound.
 */
import { unfinished } from "./text.ts";

/** How often the turn is looked at: the sound's level, the detector's word, the pause so far. */
export const TICK_MS = 40;
/** Sound this long is a turn begun: a click or a knock isn't. */
export const BEGUN_MS = 120;
/** The sound this long gone, it has dropped: the turn's hearing starts, and captions stop. */
export const DROPPED_MS = 250;
/** How long without sound ends a turn: long enough for a breath, short enough to feel heard. */
export const PAUSE_MS = 800;
/** How often the words so far are heard again, for the caption. */
export const CAPTION_MS = 450;
/** How long the words heard must stay the same to end a turn, where the sound itself never drops. */
export const STILL_MS = 1300;
/** Sound with nobody's voice in it for this long ends a turn, however loud it is. */
export const VOICELESS_MS = 700;
/**
 * How soon after the sound drops the engine is asked whether the turn sounds finished: at once,
 * and the turn's hearing with it (2026-12-21; it was 80 ms, the hearing after the answer).
 */
export const ASK_MS = 0;
/** How much of the microphone before the turn began goes with it when asking. */
export const BEFORE_MS = 1500;

/** How sure the sound must be that a turn is over: Pipecat's own threshold for Smart Turn. */
export const SURE = 0.5;
/**
 * How unsure, to wait as for a line mid-thought. Between this and `SURE` the pause decides: a
 * short "yes" or "zoom in" often sounds unfinished to Smart Turn, a breath mid-sentence far more
 * so (turn-bench.ts, 2026-12-20).
 */
export const UNSURE = 0.1;
/**
 * How long after the sound drops a turn that sounded very unfinished is asked about again, before
 * it is waited on: asked at once, a finished "yes" or "zoom in" can sound very unfinished, with so
 * little quiet after it. Not later: by 200 ms the quiet itself sounds finished, and a breath
 * mid-sentence was cut off (turn-bench.ts, 2026-12-21).
 */
export const AGAIN_MS = 80;

/** The engine's answers on a turn, from the moment its sound dropped (`at`): asked at once, and again where that sounded very unfinished. */
export type Verdict = { at: number; sure?: number | null; again?: { sure?: number | null } };

/**
 * The answer a turn goes by: the first; where it says very unfinished, the second, once it has
 * come. Undefined while there is none to go by: the pause decides until then.
 */
export function verdictSure(v: Verdict | null | undefined): number | null | undefined {
  if (!v) return undefined;
  if (v.sure != null && v.sure < UNSURE) return v.again?.sure ?? undefined;
  return v.sure;
}

/** Whether to ask again: the first answer said very unfinished, and the quiet has gone on a while. */
export const askAgain = (v: Verdict, quietMs: number): boolean =>
  v.sure != null && v.sure < UNSURE && !v.again && quietMs > AGAIN_MS;
/** How much longer a line that stops mid-thought is waited on. */
export const MID_MS = 1800;

/**
 * How long after the sound drops a turn is over, in milliseconds. `sure` is how sure the engine
 * is, by the sound, that the person has finished: undefined while it is asked, null where it
 * can't tell. Without it, the pause decides, longer for a line that stops mid-thought ("tell me
 * more about…"). With it, a turn that sounds finished is over now, and one that surely sounds
 * unfinished is waited on as a line mid-thought is. A line ending on "about" is waited on
 * whatever it sounds like, so one that sounds finished is over only once its words are all heard
 * (`heardAll`): Smart Turn answers before they are, and "tell me more about the…" may sound
 * finished (the testing kit, 2026-12-20). Until then, the pause decides.
 */
export function turnWait({
  pauseMs,
  heard,
  heardAll = false,
  sure,
  midMs = MID_MS,
  holdBelow = UNSURE,
}: {
  pauseMs: number;
  heard: string;
  /** Whether `heard` is the whole turn to its pause: its own hearing, not captions that lag. */
  heardAll?: boolean;
  sure?: number | null | undefined;
  /** How much longer mid-thought is waited on. */
  midMs?: number;
  /** Under this, it sounds unfinished enough to wait as mid-thought. */
  holdBelow?: number;
}): number {
  const mid = unfinished(heard);
  if (sure === undefined || sure === null) return mid ? pauseMs + midMs : pauseMs;
  if (sure >= SURE && !mid) return heardAll ? 0 : pauseMs;
  return mid || sure < holdBelow ? pauseMs + midMs : pauseMs;
}
