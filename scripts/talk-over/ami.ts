/**
 * What real people say over one another, read from the AMI Meeting Corpus's own annotations
 * (groups.inf.ed.ac.uk/ami, CC BY 4.0): its dialogue acts, each a run of timed words by one
 * speaker. Two kinds are taken, for talk-over.ts to play to the rule that decides whether a
 * reply stops:
 *
 * - A backchannel is the corpus's own label (`bck`: "yeah", "mm-hmm", "okay"), kept when it lies
 *   inside another speaker's act.
 * - An interruption is derived here, because the corpus labels none: an act of three words or
 *   more that is not a backchannel, a stall or a fragment; that starts inside another speaker's
 *   act, half a second or more after it began and 0.3 s or more before it ends; after which that
 *   speaker gives way, their last word before a gap of a second ending within 2 s; and which
 *   goes on past that point. Nobody listened to these: they are chosen by timing.
 *
 * Fixed on 2027-01-01, before any of the recordings was heard.
 */

export type Word = { start: number; end: number; text: string };

/** A dialogue act: its speaker (A to D in the meeting), its type as the corpus names it, its words. */
export type Act = {
  meeting: string;
  speaker: string;
  kind: string | undefined;
  start: number;
  end: number;
  words: Word[];
};

/** An act said over another speaker. */
export type Over = Act & { what: "backchannel" | "interruption" };

const decoded = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** The corpus's act types by id (ontologies/da-types.xml): `ami_da_1` is `bck`. */
export function typesOf(xml: string): Map<string, string> {
  return new Map(
    [...xml.matchAll(/<da-type\s+nite:id="([^"]+)"\s+name="([^"]+)"/g)].map((m) => [
      m[1] ?? "",
      m[2] ?? "",
    ]),
  );
}

/** One speaker's acts in a meeting, from their dialogue-act file and their words file. */
export function actsOf(
  meeting: string,
  speaker: string,
  actsXml: string,
  wordsXml: string,
  types: Map<string, string>,
): Act[] {
  // Every element of the words file in its order; only spoken words carry times and count.
  const order: string[] = [];
  const spoken = new Map<string, Word>();
  for (const m of wordsXml.matchAll(/<(\w+)\s+nite:id="([^"]+)"([^>]*?)(?:\/>|>([^<]*)<\/\1>)/g)) {
    const [, tag, id, attributes, text] = m;
    if (id === undefined) continue;
    order.push(id);
    const start = /starttime="([^"]+)"/.exec(attributes ?? "")?.[1];
    const end = /endtime="([^"]+)"/.exec(attributes ?? "")?.[1];
    if (tag !== "w" || start === undefined || end === undefined) continue;
    if (/punc="true"/.test(attributes ?? "")) continue;
    spoken.set(id, { start: Number(start), end: Number(end), text: decoded(text ?? "") });
  }
  const index = new Map(order.map((id, i) => [id, i]));
  const acts: Act[] = [];
  for (const m of actsXml.matchAll(/<dact\b[^>]*>([\s\S]*?)<\/dact>/g)) {
    const body = m[1] ?? "";
    const type = /<nite:pointer\b[^>]*href="[^"]*#id\(([^)]+)\)"/.exec(body)?.[1];
    const child = /<nite:child\b[^>]*href="([^"]+)"/.exec(body)?.[1];
    if (type === undefined || child === undefined) continue;
    const ids = [...child.matchAll(/id\(([^)]+)\)/g)].map((i) => i[1] ?? "");
    const first = index.get(ids[0] ?? "");
    const last = index.get(ids.at(-1) ?? "");
    if (first === undefined || last === undefined) continue;
    const words = order.slice(first, last + 1).flatMap((id) => {
      const w = spoken.get(id);
      return w ? [w] : [];
    });
    const [head, tail] = [words[0], words.at(-1)];
    if (!head || !tail) continue;
    acts.push({ meeting, speaker, kind: types.get(type), start: head.start, end: tail.end, words });
  }
  return acts;
}

/** The backchannels and derived interruptions among a meeting's acts, in the acts' order. */
export function saidOver(acts: readonly Act[]): Over[] {
  const out: Over[] = [];
  for (const x of acts) {
    const others = acts.filter((y) => y.speaker !== x.speaker && y.kind !== "bck");
    if (x.kind === "bck") {
      if (others.some((y) => y.start <= x.start && x.end <= y.end))
        out.push({ ...x, what: "backchannel" });
      continue;
    }
    if (x.kind === "stl" || x.kind === "fra" || x.words.length < 3) continue;
    for (const y of others) {
      if (!(y.start + 0.5 <= x.start && x.start <= y.end - 0.3)) continue;
      // The other speaker's words from here on, up to their first gap of a second.
      const later = acts
        .filter((a) => a.speaker === y.speaker)
        .flatMap((a) => a.words)
        .filter((w) => w.end > x.start)
        .sort((a, b) => a.start - b.start || a.end - b.end);
      let stop = x.start;
      for (const w of later) {
        if (w.start - stop >= 1) break;
        stop = Math.max(stop, w.end);
      }
      if (stop - x.start <= 2 && x.end > stop) {
        out.push({ ...x, what: "interruption" });
        break;
      }
    }
  }
  return out;
}

/** An interruption is heard for this long at most: its opening is what would stop a reply. */
const OPENING_S = 4;
/** The sound kept either side of the words. */
const EDGE_S = 0.1;
/** How much louder than the room the speaker must be on their own headset. */
const OVER_ROOM_DB = 10;

const db = (x: Float32Array, from: number, to: number) => {
  let sum = 0;
  const n = Math.max(0, Math.min(to, x.length) - from);
  for (let i = from; i < from + n; i++) sum += (x[i] ?? 0) ** 2;
  return n ? 20 * Math.log10(Math.sqrt(sum / n) + 1e-9) : -180;
};

/**
 * Where an act is cut from its speaker's own headset recording, or null when it is left out. A
 * headset also picks up the other people in the room, so a clip is kept only if the speaker is
 * 10 dB or more louder over the words than in the nearest half second before them in which
 * they said nothing (within 3 s): that half second is the room alone.
 */
export function clipOf(
  over: Over,
  headset: Float32Array,
  rate: number,
  said: readonly Word[],
): { from: number; to: number; endS: number; overRoomDb: number; text: string } | null {
  const start = over.start;
  const endS = over.what === "interruption" ? Math.min(over.end, start + OPENING_S) : over.end;
  let quiet: number | null = null;
  for (let t = start - 0.6; t >= start - 3 && t >= 0; t -= 0.1)
    if (!said.some((w) => w.start < t + 0.5 && w.end > t)) {
      quiet = t;
      break;
    }
  if (quiet === null) return null;
  const overRoomDb =
    db(headset, Math.trunc(start * rate), Math.trunc(endS * rate)) -
    db(headset, Math.trunc(quiet * rate), Math.trunc((quiet + 0.5) * rate));
  if (overRoomDb < OVER_ROOM_DB) return null;
  return {
    from: Math.max(0, Math.trunc((start - EDGE_S) * rate)),
    to: Math.min(headset.length, Math.trunc((endS + EDGE_S) * rate)),
    endS,
    overRoomDb,
    text: over.words
      .filter((w) => w.end <= endS + 1e-6)
      .map((w) => w.text)
      .join(" "),
  };
}

/** Who wears which headset in each meeting (corpusResources/meetings.xml): `meeting speaker` to channel and person. */
export function headsetsOf(xml: string): Map<string, { channel: number; person: string }> {
  const out = new Map<string, { channel: number; person: string }>();
  for (const m of xml.matchAll(/<meeting\b[^>]*observation="([^"]+)"[^>]*>([\s\S]*?)<\/meeting>/g))
    for (const s of (m[2] ?? "").matchAll(/<speaker\b([^>]*)\/>/g)) {
      const of = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(s[1] ?? "")?.[1];
      const [channel, speaker, person] = [of("channel"), of("nxt_agent"), of("global_name")];
      if (channel !== undefined && speaker !== undefined)
        out.set(`${m[1] ?? ""} ${speaker}`, { channel: Number(channel), person: person ?? "" });
    }
  return out;
}
