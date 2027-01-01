/**
 * Scores a replay of real speech (real-speech.ts) against eot-bench's labels: each turn's pauses
 * ("hold": the person goes on after it) and its true end ("eot"). No model judges anything: the
 * labels are the dataset's, and the word before a pause is classed by the fixed lists here.
 */
import { createHash } from "node:crypto";

export type Span = { start: number; end: number; label: string };
export type Turn = {
  id: string;
  /** Who is speaking, as eot-bench groups them: "general", "accented", "short_turns". */
  cohort: string;
  duration: number;
  /** The silences in the turn, in seconds from its start. */
  spans: Span[];
  words: { start: number; end: number; word: string }[];
};

/** Slack on a label's edge, in seconds. */
const EDGE_S = 0.05;
/** A turn ended this soon after a pause was decided in the pause: the detector lags the sound. */
const LAG_S = 0.25;
/** The conversation ends any turn half a minute after it began, whatever is heard. */
const LONGEST_S = 29;

const FILLERS = new Set("um uh uhm umm er erm ah eh hmm mm mhm".split(" "));
const FUNCTION = new Set(
  "a an the and or but so because if then than that this these those of to in on at by for with from about into over under as is are was were be been being am do does did have has had will would can could should may might must i you he she it we they me my your his her its our their him them us not no".split(
    " ",
  ),
);
const NUMBERS = new Set(
  "zero oh one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand".split(
    " ",
  ),
);

/** What a pause follows, by the word before it as the dataset wrote it. */
export const KINDS = [
  "the end of a sentence",
  "a comma",
  "a number or a letter",
  "a content word",
  "a function word",
  "a filler",
  "nothing said",
] as const;
export type Kind = (typeof KINDS)[number];

export function kindOf(word: string): Kind {
  const raw = word.trim();
  if (!raw) return "nothing said";
  const bare = raw.replace(/[^\p{L}\p{N}_']/gu, "").toLowerCase();
  if (FILLERS.has(bare)) return "a filler";
  if (/[.?!]$/.test(raw)) return "the end of a sentence";
  if (
    NUMBERS.has(bare) ||
    /^\d+$/.test(bare) ||
    (bare.length === 1 && bare !== "a" && bare !== "i")
  )
    return "a number or a letter";
  if (FUNCTION.has(bare)) return "a function word";
  if (/[,;:]$/.test(raw)) return "a comma";
  return "a content word";
}

export type Verdict = {
  /** Whether the turn has a labelled true end: one that stops mid-thought has none. */
  whole: boolean;
  /** Each pause the replay reached, and whether the turn was ended in it. */
  pauses: { kind: Kind; seconds: number; ended: boolean }[];
  /** Where the person was cut off, if they were. */
  cut: "in a pause" | "while speaking" | "by the half-minute limit" | null;
  /** How long after the true end the turn was ended, in seconds, where it wasn't cut off. */
  waitS: number | null;
};

/** What ending `turn` at `closedS` seconds (null: never) did to it. */
export function verdict(closedS: number | null, turn: Turn): Verdict {
  const spans = [...turn.spans].sort((a, b) => a.start - b.start);
  const holds = spans.filter((s) => s.label === "hold");
  const end = spans.find((s) => s.label === "eot");
  const closed = closedS ?? Infinity;
  const before = (s: Span) => turn.words.filter((w) => w.end <= s.start + 0.08).at(-1)?.word ?? "";
  const out: Verdict = { whole: end !== undefined, pauses: [], cut: null, waitS: null };
  for (const hold of holds) {
    if (hold.start >= closed) break; // Never reached: the turn had ended.
    const ended = hold.start <= closed && closed <= hold.end + LAG_S;
    out.pauses.push({ kind: kindOf(before(hold)), seconds: hold.end - hold.start, ended });
    if (ended) out.cut = "in a pause";
  }
  if (out.cut) return out;
  const began = turn.words[0]?.start ?? 0;
  if (end && closed < end.start - EDGE_S)
    out.cut = closed - began >= LONGEST_S ? "by the half-minute limit" : "while speaking";
  else if (!end && closed <= (holds.at(-1)?.end ?? 0)) out.cut = "while speaking";
  else if (end && closedS !== null) out.waitS = closed - end.start;
  return out;
}

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))] ?? 0) : 0;
};
const share = (xs: boolean[]) => `${String(xs.filter(Boolean).length)}/${String(xs.length)}`;

/** The numbers for one rule, lower is better for each: `closed` is when each turn was ended. */
export function metrics(played: { turn: Turn; closedS: number | null }[]) {
  const all = played.map((p) => ({ turn: p.turn, ...verdict(p.closedS, p.turn) }));
  const whole = all.filter((v) => v.whole);
  const waits = whole.flatMap((v) => (v.waitS === null ? [] : [Math.round(v.waitS * 1000)]));
  const mean = waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : 0;
  const cohort = (name: string) =>
    share(whole.filter((v) => v.turn.cohort === name).map((v) => v.cut !== null));
  const pauses = all.flatMap((v) => v.pauses);
  const out: Record<string, number | string> = {
    "Whole turns cut off": share(whole.map((v) => v.cut !== null)),
    "… general speakers": cohort("general"),
    "… accented speakers": cohort("accented"),
    "… short turns": cohort("short_turns"),
    "… of them by the half-minute limit": whole.filter((v) => v.cut === "by the half-minute limit")
      .length,
    "Whole turns: ended after the true end, mean (ms)": mean,
    "Whole turns: … median (ms)": pct(waits, 0.5),
    "Whole turns: … p90 (ms)": pct(waits, 0.9),
    "Whole turns waited on over 1.5 s": waits.filter((ms) => ms > 1500).length,
    "Pauses mid-turn that ended it": share(pauses.map((p) => p.ended)),
  };
  for (const kind of KINDS)
    out[`… after ${kind}`] = share(pauses.filter((p) => p.kind === kind).map((p) => p.ended));
  return out;
}

/** Whether each whole turn was cut off, by its id: to set two rules side by side. */
export function cuts(played: { turn: Turn; closedS: number | null }[]): Map<string, boolean> {
  return new Map(
    played.flatMap((p) => {
      const v = verdict(p.closedS, p.turn);
      return v.whole ? [[p.turn.id, v.cut !== null] as const] : [];
    }),
  );
}

/**
 * The exact two-sided McNemar test for two rules on the same turns: `onlyA` turns cut off by the
 * first alone, `onlyB` by the second alone. The chance of a split this uneven if neither is better.
 */
export function mcnemar(onlyA: number, onlyB: number): number {
  const n = onlyA + onlyB;
  if (!n) return 1;
  // Each term of the binomial, built up from the last to stay within a number's range.
  let term = 0.5 ** n;
  let tail = term;
  for (let i = 1; i <= Math.min(onlyA, onlyB); i++) {
    term *= (n - i + 1) / i;
    tail += term;
  }
  return Math.min(1, 2 * tail);
}

/**
 * Which half a turn is in, by its id alone: rules are tried on "tune" and measured on "test", so
 * a number isn't read off the turns a rule was fitted to.
 */
export const halfOf = (id: string): "tune" | "test" =>
  (createHash("sha1").update(id).digest()[0] ?? 0) % 2 === 0 ? "tune" : "test";
