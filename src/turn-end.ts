/**
 * When a turn is over: the timings that end it, shared by the conversation and the replay that
 * measures it (scripts/turn-bench.ts), and the rule that weighs the pause, the words and the sound.
 */
import { unfinished, wholeAnswer, words } from "./text.ts";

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
 * How soon after the sound drops the engine is asked whether the turn sounds finished; the turn's
 * hearing starts with the question (2026-12-21; it started after the answer). Not sooner: with
 * less quiet after the last word, Smart Turn hears a short "yes" as very unfinished more often,
 * and the turn is waited on (scripts/latency, five voices).
 */
export const ASK_MS = 80;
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
/** How much longer a line that stops mid-thought is waited on. */
export const MID_MS = 1800;
/**
 * How long after the sound drops a turn that sounds finished is over. Not at once: people who go
 * on within a third of a second were cut off, and more of them on a faster machine, where the
 * answer comes sooner (eot-bench's English turns, 2026-12-31).
 */
export const FINISHED_MS = 300;
/** How much longer a line ending on a number or a single letter is waited on. */
export const NUMBER_MS = 600;

/** Words a person pauses after while reading something out: "two, one, six…". */
const COUNTED = new Set(
  "zero oh one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand".split(
    " ",
  ),
);
const counted = (word: string) =>
  COUNTED.has(word) || /^\d+$/.test(word) || (word.length === 1 && word !== "a" && word !== "i");
/**
 * Whether a line ends on a number or a single letter, as a phone number or a spelled name does.
 * "One" is a number only after another: "have a good one" and "either one" end on it too.
 * English only, as `unfinished` is.
 */
export const counting = (line: string) => {
  const said = words(line);
  const last = said.at(-1) ?? "";
  return counted(last) && (last !== "one" || counted(said.at(-2) ?? ""));
};

/**
 * How long after the sound drops a turn is over, in milliseconds. `sure` is how sure the engine
 * is, by the sound, that the person has finished: undefined while it is asked, null where it
 * can't tell. Without it, the pause decides, longer for a line that stops mid-thought ("tell me
 * more about…"). With it, a turn that sounds finished is over `finishedMs` after the sound drops,
 * and one that surely sounds unfinished is waited on as a line mid-thought is. A line ending on
 * "about" is waited on whatever it sounds like, so one that sounds finished is over only once its
 * words are all heard (`heardAll`): Smart Turn answers before they are, and "tell me more about
 * the…" may sound finished (the testing kit, 2026-12-20). Until then, the pause decides. And it
 * decides a short, whole answer ("No.") all heard, however unfinished it sounds: Smart Turn often
 * hears those as very unfinished, and they were waited on for 2.6 s. Not over at once: "No. …
 * Well, maybe."
 *
 * A line ending on a number or a single letter ("four four seven one", "g, o, m") is waited on
 * for the pause and `numberMs` more, whatever it sounds like: each piece of a phone number sounds
 * finished, and a pause after one ended the turn in 29 of 99 cases, 5 of 113 with this wait
 * (eot-bench's English turns, 2026-12-31). One that surely sounds unfinished was waited on for
 * 2.6 s, and is now for this long too.
 */
export function turnWait({
  pauseMs,
  heard,
  heardAll = false,
  sure,
  midMs = MID_MS,
  holdBelow = UNSURE,
  finishedMs = FINISHED_MS,
  numberMs = NUMBER_MS,
  words = true,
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
  /** How long after the sound drops a turn that sounds finished is over; never past the pause. */
  finishedMs?: number;
  /** How much longer a line ending on a number or a single letter is waited on; 0, as any other. */
  numberMs?: number;
  /** Whether a line that stops mid-thought by its words is waited on; false, as any other. */
  words?: boolean;
}): number {
  if (words && unfinished(heard)) return pauseMs + midMs;
  if (numberMs > 0 && counting(heard)) return pauseMs + numberMs;
  if (sure === undefined || sure === null) return pauseMs;
  if (sure >= SURE) return heardAll ? Math.min(pauseMs, finishedMs) : pauseMs;
  const held = sure < holdBelow && !(heardAll && wholeAnswer(heard));
  return held ? pauseMs + midMs : pauseMs;
}
