import { unfinished } from "./text.ts";

/** How sure the sound must be that a turn is over: Pipecat's own threshold for Smart Turn. */
export const SURE = 0.5;
/**
 * How unsure, to wait as for a line mid-thought. Between this and `SURE` the pause decides: a
 * short "yes" or "zoom in" often sounds unfinished to Smart Turn, a breath mid-sentence far more
 * so (turn-bench.ts, 2026-12-20).
 */
export const UNFINISHED = 0.1;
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
  holdBelow = UNFINISHED,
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
