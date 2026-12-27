/**
 * What a conversation's words are taken to mean: whether a line is finished, whether
 * words over a reply interrupt it, a reply cut into what can be said. No sound here.
 */

/**
 * The meter's level for the mic's sound, or null when the meter would barely move: it was
 * compared unscaled against the scaled level, so voice state changed every tick (2026-12-10).
 */
export function levelShown(raw: number, was: number): number | null {
  const shown = Math.min(1, raw * 6);
  return Math.abs(shown - was) > 0.02 ? shown : null;
}
/** Small sounds that are not a turn of their own, and never an interruption. */
const BACKCHANNEL = new Set(
  "hey hi hello ok okay yeah yes yep yup mm mhm hmm hm uh um ah oh right sure cool nice great thanks".split(
    " ",
  ),
);
export const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
export const real = (s: string) => words(s).filter((w) => !BACKCHANNEL.has(w));
/** Sounds that are not words at all: alone, they are not a turn. "Yes" and "okay" are: they answer a question. */
export const FILLER = new Set("um uh hmm hm mm mhm ah oh er erm".split(" "));
export const said = (s: string) => words(s).filter((w) => !FILLER.has(w));
/** Words a sentence doesn't end on: heard last, the person is still going, however long the pause. */
const UNFINISHED = new Set(
  "about to the a an and or but of for with on in at from by into that which is are was my our your their this these so because if then than as like".split(
    " ",
  ),
);
/** Verbs these words finish instead of leaving open: "zoom in", "carry on". */
const WITH = new Set(
  "zoom go turn switch carry hold move log sign fill check drill come scroll keep".split(" "),
);
/** A line that stops mid-thought: "tell me more about". "Zoom in" and "delete that" don't. */
export const unfinished = (line: string) => {
  const said = words(line);
  const last = said.at(-1) ?? "";
  if (!UNFINISHED.has(last)) return false;
  if (WITH.has(said.at(-2) ?? "")) return false;
  // A short order that ends on what it points at: "expand this", "undo that".
  return !((last === "this" || last === "that" || last === "these") && said.length <= 4);
};
/** One word that is no turn by itself: a scrap of something said over a reply, as "to". */
export const scrap = (line: string) => words(line).length === 1 && unfinished(line);
/** What the turn's hearing makes up from faint noise: believed only when the captions heard words too. */
const MADE_UP = new Set(
  "thank you|thanks|thank you very much|thanks for watching|thank you for watching|okay|ok|bye|goodbye|you|so".split(
    "|",
  ),
);
export const madeUp = (line: string) => MADE_UP.has(words(line).join(" "));
/** A reply's closing word after its step: "Done.", "OK." */
export const closing = (text: string) => /^(done|ok|okay)?[.!]?$/i.test(text.trim());
/** Words that stop a reply by themselves. "That's enough" does, by its "enough". */
const STOPPERS = new Set("stop wait pause enough cancel quiet no".split(" "));

/**
 * What people say while they listen, by language: said over a reply, alone or together ("oh, I
 * see", "yeah, sounds good"), they never stop it. "Got it" and "makes sense" are among them: the
 * reply goes on (2026-12-20, it had stopped). "No", "wait" and "stop" are left out: they stop
 * it. After pipedog's lists (BSD-2), for the languages Parakeet hears most.
 */
export const BACKCHANNELS: Readonly<Record<string, readonly string[]>> = {
  en: "yes|yeah|yep|yup|ok|okay|right|alright|all right|sure|uh huh|mhm|mm|mm hm|mm hmm|hmm|hm|uh|um|ah|oh|i see|got it|makes sense|that makes sense|understood|i understand|i know|cool|great|fine|good|nice|perfect|awesome|interesting|wow|exactly|totally|true|that's true|absolutely|definitely|indeed|of course|fair enough|sounds good|that sounds good|go on|go ahead|keep going|carry on|thanks|thank you".split(
    "|",
  ),
  es: "sí|si|vale|claro|ajá|aja|eh|bueno|de acuerdo|entiendo|ya|exacto|perfecto|bien|muy bien|sigue".split(
    "|",
  ),
  fr: "oui|ouais|d'accord|dac|euh|bien sûr|je vois|exactement|parfait|voilà|bon|très bien|vas y".split(
    "|",
  ),
  de: "ja|jo|genau|klar|aha|stimmt|gut|alles klar|verstehe|ich verstehe|richtig|super".split("|"),
  it: "sì|certo|va bene|capito|esatto|perfetto|giusto|bene|vai".split("|"),
  pt: "sim|tá|ta|certo|entendi|exato|perfeito|beleza|tá bom|ta bom|uhum".split("|"),
};
/** Every language's, as words, longest first: hearing doesn't say which language it heard. */
const LISTENING = Object.values(BACKCHANNELS)
  .flat()
  .map(words)
  .sort((a, b) => b.length - a.length);

/** Whether these words are only what people say while listening, `more` (an app's own) too. */
export function listening(said: readonly string[], more: readonly string[] = []): boolean {
  if (!said.length) return false;
  return madeOf(said, more.length ? [...more.map(words), ...LISTENING] : LISTENING);
}
/** Whether these words are only these phrases, one after another. */
function madeOf(said: readonly string[], phrases: readonly (readonly string[])[]): boolean {
  for (let at = 0; at < said.length;) {
    const match = phrases.find((p) => p.length && p.every((w, i) => said[at + i] === w));
    if (!match) return false;
    at += match.length;
  }
  return true;
}

/**
 * Answers that are whole as they are, alone or together ("no, not yet"). A list of them, not of
 * what to leave out: hearing ends the start of a line with a full stop too, "Tell me, hmm…" as
 * "Tell me." and "Rename, uh…" as "Rename." (2026-12-26). English only, as hearing doesn't say
 * which language it heard. "I don't" and "wait" are left out: more often follows them.
 */
const ANSWERS =
  "yes|yeah|yep|yup|no|nope|nah|not yet|not really|not now|not today|not sure|i'm not sure|i don't know|maybe|never|ok|okay|right|all right|alright|sure|of course|correct|exactly|absolutely|definitely|true|that's true|that's right|that's correct|that's fine|that's all|that's it|fine|good|great|perfect|sounds good|i see|i know|got it|go ahead|please|thanks|thank you|hello|hi|bye|goodbye"
    .split("|")
    .map(words)
    .sort((a, b) => b.length - a.length);
/**
 * A short, whole answer: "No.", "Yes, go ahead." Only where the hearing ends it as a sentence:
 * one that gives no marks can't say, and "No..." trails off.
 */
export const wholeAnswer = (line: string) => {
  const said = words(line);
  return (
    said.length > 0 && said.length <= 4 && /[^.][.?!]$/.test(line.trim()) && madeOf(said, ANSWERS)
  );
};

const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length] ?? 0;
}

/**
 * What was heard, with a box's name put right where the words sound like one and
 * aren't it: "weightless d-mail" on a map with Waitlist email. Only a name of
 * some length, starting with the same letter and mostly the same letters, so
 * ordinary words are left as they were heard.
 */
export function namesFixed(heard: string, names: readonly string[]): string {
  const spoken = heard.split(/\s+/).filter(Boolean);
  let best: { from: number; to: number; name: string; like: number } | null = null;
  for (const name of names) {
    const want = letters(name);
    const count = name.split(/\s+/).length;
    // Too short to guess at, or already said right.
    if (want.length < 8 || letters(heard).includes(want)) continue;
    for (const n of [count, count + 1, count - 1, count + 2])
      for (let from = 0; n > 0 && from + n <= spoken.length; from++) {
        const got = letters(spoken.slice(from, from + n).join(""));
        if (got[0] !== want[0]) continue;
        const byLetters = 1 - distance(got, want) / Math.max(got.length, want.length);
        // How it sounds, roughly: its consonants in order. "Weightless to humail" and
        // "waitlist email" share nearly all of theirs.
        const a = sounds(got);
        const b = sounds(want);
        const bySound = b.length >= 5 ? 1 - distance(a, b) / Math.max(a.length, b.length) : 0;
        const like = Math.max(byLetters, bySound >= 0.72 && byLetters >= 0.4 ? bySound : 0);
        if (like >= 0.58 && like > (best?.like ?? 0)) best = { from, to: from + n, name, like };
      }
  }
  if (!best) return heard;
  // Its closing marks, from the end back: /[.,!?]+$/ tries again from each mark of a long run.
  const last = spoken[best.to - 1] ?? "";
  let marks = last.length;
  while (marks > 0 && ".,!?".includes(last.charAt(marks - 1))) marks--;
  const end = last.slice(marks);
  return [...spoken.slice(0, best.from), best.name + end, ...spoken.slice(best.to)].join(" ");
}

/** A word's consonants in order, like sounds made one: what is left of a name when it is misheard. */
const sounds = (s: string) =>
  s
    .replace(/[aeiouyh]/g, "")
    .replace(/gh?/g, "")
    .replace(/[dt]+/g, "t")
    .replace(/[sz]+/g, "s")
    .replace(/[ckq]+/g, "k")
    .replace(/(.)\1+/g, "$1");

/**
 * Markdown's links as their words: "[the plan](https://…)" is "the plan". Read once, whatever
 * is in it: as a pattern, every "[" never closed was read to the end of the text.
 */
function linksAsWords(text: string): string {
  let out = "";
  let at = 0;
  let close = -1;
  for (let open = text.indexOf("["); open >= 0; open = text.indexOf("[", open + 1)) {
    if (open < at) continue;
    if (close <= open) close = text.indexOf("]", open + 1);
    if (close < 0) break;
    if (close === open + 1 || text[close + 1] !== "(") continue;
    const end = text.indexOf(")", close + 2);
    if (end < 0) break;
    out += text.slice(at, open) + text.slice(open + 1, close);
    at = end + 1;
  }
  return out + text.slice(at);
}

/** A reply as it should sound, not look: Markdown's marks, code and emoji out. */
export function spokenText(text: string): string {
  return (
    linksAsWords(text.replace(/```[\s\S]*?```/g, " "))
      .replace(/[*_`#>|]+/g, "")
      .replace(/\p{Extended_Pictographic}/gu, "")
      // Status and plan signs that aren't emoji, so they're never read aloud (38.29, 38.18).
      .replace(/[◌◐⇉]/gu, "")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/** How many words come before a break for it to be one: "I'm sorry," is said by itself. */
const BEFORE_COMMA = 2;
const BEFORE_MARK = 4;
/** With no mark in this many words, a joining word is a break too. */
const BEFORE_JOINING = 8;
/**
 * Where a clause ends with no mark: before "because", "but", "since", and a "so" that starts a
 * clause of its own ("so you", not "so good"). The word after it has begun.
 */
const JOINING =
  /\s+(?=(?:because|but|since)\s+\S|so\s+(?:i|you|we|they|he|she|it|the|that|this|there|your|my|our)\b)/gi;
/** What a "but" belongs to: "nothing but", "all but". */
const ALL_BUT = /\b(?:nothing|anything|everything|all|none|no one)$/i;

/**
 * A reply's first clause, when it is long enough to say on its own: up to a comma with two
 * words before it, another mark (colon, semicolon, dash) with four, or a joining word with
 * eight, and the next word begun. Said before its sentence ends, the reply starts sooner; null
 * when `text` has none yet.
 */
export function firstClause(text: string): { clause: string; rest: string } | null {
  const count = (s: string) => s.trim().split(/\s+/).length;
  const cut = (at: number) => ({
    clause: text.slice(0, at).trim(),
    rest: text.slice(at).trimStart(),
  });
  let first = Infinity;
  for (const m of text.matchAll(/[,;:\u2013\u2014](?=\s+\S)/g))
    if (count(text.slice(0, m.index + 1)) >= (m[0] === "," ? BEFORE_COMMA : BEFORE_MARK)) {
      first = m.index + 1;
      break;
    }
  for (const m of text.matchAll(JOINING)) {
    if (m.index >= first) break;
    const before = text.slice(0, m.index);
    if (count(before) >= BEFORE_JOINING && !ALL_BUT.test(before)) return cut(m.index);
  }
  return first === Infinity ? null : cut(first);
}

/** The whole sentences at the start of `text`, and what is left after them. */
export function sentencesIn(text: string): { whole: string[]; rest: string } {
  const whole: string[] = [];
  let rest = text;
  for (;;) {
    const m = /^([\s\S]*?[.!?]["')\]]*)(\s+|$)/.exec(rest);
    if (!m?.[1] || (m[2] === "" && !/\n$/.test(text))) break;
    whole.push(m[1].trim());
    rest = rest.slice(m[0].length);
  }
  return { whole: whole.filter(Boolean), rest };
}

/**
 * Is what was heard over a reply the person's own words, or the reply leaking back in? What
 * leaks past the echo canceller is a rough hearing of the reply, so a word near one of the
 * reply's counts as the reply's.
 */
export function ownWords(
  heard: string,
  reply: string,
  { backchannels = [] }: { backchannels?: readonly string[] } = {},
): string[] {
  const said = words(reply);
  const near = (w: string) =>
    said.some((r) => r === w || (w.length >= 5 && r.length >= 5 && distance(w, r) <= 2));
  const own = words(heard).filter((w) => !near(w));
  // "Oh, I see": only showing they're listening, however many words it takes.
  if (listening(own, backchannels)) return [];
  return own.filter((w) => !BACKCHANNEL.has(w));
}

/** A sentence of the reply as it was said: when its sound started, and when it ended or will. */
export type SaidSentence = { text: string; from: number; to: number };

/**
 * The words of the reply said since `since`, each placed in its sentence by how far into it it
 * is: only these can be coming back into the microphone. Against the whole reply, a question
 * about what it said ("what's in the scope?") was all the reply's own words, and stopped nothing.
 */
export function saidSince(sentences: readonly SaidSentence[], since: number): string {
  const out: string[] = [];
  for (const s of sentences) {
    if (s.to < since) continue;
    const length = Math.max(1, s.text.length);
    for (const m of s.text.matchAll(/\S+/g)) {
      const end = s.from + ((s.to - s.from) * (m.index + m[0].length)) / length;
      if (end >= since) out.push(m[0]);
    }
  }
  return out.join(" ");
}

/**
 * Whether what was heard over a reply stops it. `backchannels`: more of what people say while
 * listening, which never does (`BACKCHANNELS` has the usual ones).
 */
export function interrupts(
  heard: string,
  reply: string,
  options: { backchannels?: readonly string[] } = {},
): boolean {
  // "Thank you." is what hearing makes of the reply's own echo: it stops nothing.
  if (madeUp(heard)) return false;
  const own = ownWords(heard, reply, options);
  // A real interruption brings words of its own: at least two, not the reply's and not "okay";
  // or one that says so by itself, as "stop" and "wait" do.
  return own.length >= 2 || own.some((w) => STOPPERS.has(w));
}
