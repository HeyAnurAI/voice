/**
 * Plays recorded turns through the turn-taking as a conversation runs it, on a clock of its
 * own: the voice detector given the microphone 96 ms at a time, captions as they are heard,
 * the turn heard ahead once the sound drops, and the rule that ends the turn (turn-end.ts).
 * Each model's answer lands as long after it was asked as the model took here. Then it says
 * how long each turn took to close after the last word, and which closed while the person
 * was still going.
 *
 *   node scripts/turn-bench.ts <models folder> <recordings folder>...
 *
 * `--current` replays only the rule the conversation has now (as `pnpm eval` does), and
 * `--out <file>` says where the turns go (turn-bench.json by default).
 *
 * A folder with a set.json says each clip's kind ("whole", or a pause mid-thought); a folder
 * of WAVs alone is taken as whole turns. Sound is 16 kHz, one channel, 16-bit.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Heard } from "../src/heard.ts";
import {
  ASK_MS,
  BEFORE_MS,
  BEGUN_MS,
  CAPTION_MS,
  DROPPED_MS,
  MID_MS,
  PAUSE_MS,
  STILL_MS,
  SURE,
  TICK_MS,
  VOICELESS_MS,
  turnWait,
} from "../src/turn-end.ts";
import { words } from "../src/text.ts";
import { silero } from "../src/node/models/silero.ts";
import { parakeet } from "../src/node/models/parakeet.ts";
import { moonshine } from "../src/node/models/moonshine.ts";
import { smartTurn } from "../src/node/models/smart-turn.ts";
import { hasSpeech, voiceOnly, type HearingPart } from "../src/node/parts.ts";
import { FRAME, RATE } from "../src/audio.ts";

const LEAD_S = 0.5;
const TAIL_S = 4;

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const out = value("--out") ?? "turn-bench.json";
const [dir, ...folders] = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");
if (!dir || !folders.length) {
  console.error(
    "node scripts/turn-bench.ts <models folder> <recordings folder>... [--current] [--out <file>]",
  );
  process.exit(1);
}
const at = { dir };
const vad = silero();
const quick = moonshine();
const sure = parakeet();
const ending = smartTurn();

/** As the engine hears: nothing where there is no voice, and only the voice where there is. */
async function hearVoice(part: HearingPart, pcm: Float32Array): Promise<string> {
  const voiced = await vad.listener(at)(pcm);
  if (!hasSpeech(voiced)) return "";
  return part.hear(voiceOnly(pcm, voiced), at);
}

type Clip = { id: string; kind: string; text: string; pcm: Float32Array; voice: string };
function wav(file: string): Float32Array {
  const b = readFileSync(file);
  const d = b.indexOf("data") + 8;
  const n = Math.floor((b.length - d) / 2);
  return Float32Array.from({ length: n }, (_, i) => b.readInt16LE(d + i * 2) / 32768);
}
const clips: Clip[] = [];
for (const folder of folders) {
  const set = path.join(folder, "set.json");
  if (existsSync(set)) {
    const { clips: listed } = JSON.parse(readFileSync(set, "utf8")) as {
      clips: { id: string; kind: string; text: string }[];
    };
    // Said over a reply, not a turn of its own: `pnpm eval` hears those apart.
    for (const c of listed.filter((c) => c.kind !== "over-reply"))
      clips.push({
        ...c,
        pcm: wav(path.join(folder, `${c.id}.wav`)),
        voice: path.basename(folder),
      });
  } else
    for (const f of readdirSync(folder)
      .filter((f) => f.endsWith(".wav"))
      .sort()) {
      const txt = path.join(folder, f.replace(/\.wav$/, ".txt"));
      clips.push({
        id: `rec-${f.replace(/\.wav$/, "")}`,
        kind: "recorded",
        text: existsSync(txt) ? readFileSync(txt, "utf8").trim() : "",
        pcm: wav(path.join(folder, f)),
        voice: path.basename(folder),
      });
    }
}

/** Where the clip's sound is, by 10 ms frames within 30 dB of its loudest: its end, and its longest gap. */
function shape(pcm: Float32Array) {
  const frames = Math.floor(pcm.length / 160);
  const rms = Array.from({ length: frames }, (_, f) => {
    let s = 0;
    for (let i = f * 160; i < (f + 1) * 160; i++) s += (pcm[i] ?? 0) ** 2;
    return Math.sqrt(s / 160);
  });
  const top = Math.max(...rms);
  const voiced = rms.map((r) => r > top * 0.03);
  const first = voiced.indexOf(true);
  const last = voiced.lastIndexOf(true);
  let gap = { from: 0, to: 0 };
  for (let f = first, run = -1; f <= last; f++) {
    if (!voiced[f] && run < 0) run = f;
    if (voiced[f] && run >= 0) {
      if (f - run > gap.to - gap.from) gap = { from: run, to: f };
      run = -1;
    }
  }
  return { end: (last + 1) * 10, gapFrom: gap.from * 10, gapTo: gap.to * 10 };
}

/** One model call: its answer, and how long it took here, kept by what it was given. */
const kept = new Map<string, { value: unknown; ms: number }>();
async function timed<T>(key: string, run: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const had = kept.get(key);
  if (had) return had as { value: T; ms: number };
  const t = performance.now();
  const value = await run();
  const one = { value, ms: performance.now() - t };
  kept.set(key, one);
  return one;
}

type Method = {
  /** The rule the conversation has now: the one `pnpm eval` replays. */
  current?: boolean;
  name: string;
  askMs: number | null;
  midMs?: number;
  holdBelow?: number;
  hearsFirst?: boolean;
  hearsWithAsk?: boolean;
  /** Not closed early on a hearing of nothing (since 1.1.1). */
  notOnEmpty?: boolean;
};
type Result = { closedAt: number; heard: string; sure: number | null | undefined };

async function play(clip: Clip, method: Method): Promise<Result> {
  // Faint hiss, as a room has, so the floor follows something.
  let seed = 7;
  const hiss = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.001;
  const lead = Math.round(LEAD_S * RATE);
  const sound = new Float32Array(lead + clip.pcm.length + TAIL_S * RATE).map(hiss);
  for (let i = 0; i < clip.pcm.length; i++)
    sound[lead + i] = (sound[lead + i] ?? 0) + (clip.pcm[i] ?? 0);
  const ms = (sound.length / RATE) * 1000;

  const events: { at: number; run: () => void }[] = [];
  const later = (when: number, run: () => void) => events.push({ at: when, run });
  const heardBy = new Heard();
  const listener = vad.listener(at);
  let framesTaken = 0;
  const waiting: number[] = [];
  let asking = false;
  let given = 0;

  let floor = 0.008;
  let spoke = false;
  let spokeAt = 0;
  let loudFor = 0;
  let lastLoud = 0;
  let lastHeard = "";
  let sameSince = 0;
  let captioning = false;
  let lastCaption = 0;
  let early: { at: number; done?: boolean; text?: string } | null = null;
  let verdict: { at: number; sure: number | null | undefined } | null = null;
  const heardNow = (text: string, now: number) => {
    if (words(text).join(" ") !== words(lastHeard).join(" ")) sameSince = now;
    lastHeard = text;
  };

  for (let now = 0; now < ms; now += TICK_MS) {
    events.sort((a, b) => a.at - b.at);
    while (events[0] && events[0].at <= now) events.shift()?.run();
    const captured = Math.min(sound.length, Math.floor((now / 1000) * RATE));
    // The tap: each 32 ms as it is captured, asked about three at a time.
    while ((framesTaken + 1) * FRAME <= captured)
      waiting.push((++framesTaken * FRAME * 1000) / RATE);
    if (waiting.length >= 3 && !asking) {
      asking = true;
      const frames = waiting.splice(0).slice(-64);
      const from = Math.round(((frames[0] ?? 0) / 1000) * RATE) - FRAME;
      const pcm = sound.slice(from, from + frames.length * FRAME);
      given = from + pcm.length;
      const t = performance.now();
      const sureOf = await listener(pcm);
      const took = performance.now() - t;
      later(now + took, () => {
        asking = false;
        heardBy.add(frames, sureOf, now + took);
      });
    }
    let sum = 0;
    for (let i = Math.max(0, captured - 336); i < captured; i++) sum += (sound[i] ?? 0) ** 2;
    const level = Math.sqrt(sum / 336);
    if (level < floor) floor = floor * 0.5 + level * 0.5;
    else if (level < floor * 4) floor += (level - floor) * 0.004;
    const loudNow = level > Math.max(0.01, floor * 2.2);
    const told = heardBy.answering(now);
    const loud = !spoke
      ? told
        ? heardBy.begun(now)
        : loudNow
      : heardBy.answering(now, 3000)
        ? (loudNow && heardBy.voiceless(spokeAt) < VOICELESS_MS) || heardBy.voiceWithin(now, 200)
        : loudNow;
    if (loud) {
      loudFor += TICK_MS;
      lastLoud = now;
      if (loudFor >= BEGUN_MS && !spoke) {
        spoke = true;
        spokeAt = now;
      }
    } else if (!spoke) loudFor = 0;
    if (!spoke) continue;
    const upTo = captured;
    if (method.askMs !== null && now - lastLoud > method.askMs && verdict?.at !== lastLoud) {
      const one: { at: number; sure: number | null | undefined } = {
        at: lastLoud,
        sure: undefined,
      };
      verdict = one;
      const take = Math.min(given, Math.round(((now - spokeAt + BEFORE_MS) / 1000) * RATE));
      const { value, ms: took } = await timed(
        `end:${clip.voice}/${clip.id}:${String(given)}:${String(take)}`,
        () => ending.finished(sound.slice(given - take, given), at),
      );
      later(now + took, () => {
        one.sure = value;
      });
    }
    const verdictNow = verdict?.at === lastLoud ? verdict.sure : undefined;
    const soundsFinished = method.hearsFirst === true && verdictNow != null && verdictNow >= SURE;
    // Since 1.1.1 the turn's hearing starts with the question to Smart Turn, not after its answer.
    const asked = method.hearsWithAsk === true && verdict?.at === lastLoud;
    if ((now - lastLoud > DROPPED_MS || soundsFinished || asked) && early?.at !== lastLoud) {
      const one: { at: number; done?: boolean; text?: string } = { at: lastLoud };
      early = one;
      const { value, ms: took } = await timed(`turn:${clip.voice}/${clip.id}:${String(upTo)}`, () =>
        hearVoice(sure, sound.slice(0, upTo)).catch(() => ""),
      );
      later(now + took, () => {
        one.done = true;
        one.text = value;
        if (early === one && value) heardNow(value, now + took);
      });
    }
    const still = lastHeard !== "" && now - sameSince > STILL_MS;
    const wait = turnWait({
      pauseMs: PAUSE_MS,
      heard: lastHeard,
      // Before 0.3.1 a finished sound closed the turn on the words heard so far.
      heardAll:
        method.hearsFirst === true
          ? early?.at === lastLoud &&
            early.done === true &&
            (method.notOnEmpty !== true || (early.text ?? "").trim() !== "")
          : true,
      ...(method.midMs !== undefined ? { midMs: method.midMs } : {}),
      ...(method.holdBelow !== undefined ? { holdBelow: method.holdBelow } : {}),
      sure: method.askMs === null ? null : verdict?.at === lastLoud ? verdict.sure : undefined,
    });
    if (
      now - lastLoud > wait ||
      (still && now - lastLoud > wait) ||
      (still && now - sameSince > STILL_MS + MID_MS)
    )
      return {
        closedAt: now - LEAD_S * 1000,
        heard: lastHeard,
        sure: verdict?.at === lastLoud ? verdict.sure : undefined,
      };
    if (!captioning && now - lastLoud < DROPPED_MS && now - lastCaption > CAPTION_MS) {
      captioning = true;
      lastCaption = now;
      const { value, ms: took } = await timed(
        `caption:${clip.voice}/${clip.id}:${String(upTo)}`,
        () => hearVoice(quick, sound.slice(0, upTo)).catch(() => ""),
      );
      later(now + took, () => {
        captioning = false;
        if (value) heardNow(value, now + took);
      });
    }
  }
  return { closedAt: Infinity, heard: lastHeard, sure: undefined };
}

const methods: Method[] = [
  { name: "pause (before Smart Turn)", askMs: null },
  {
    name: "Smart Turn, hearing after its answer (1.1.0)",
    askMs: 80,
    holdBelow: 0.1,
    hearsFirst: true,
  },
  {
    name: "Smart Turn asked at 80 ms, hearing with it",
    askMs: ASK_MS,
    holdBelow: 0.1,
    hearsFirst: true,
    hearsWithAsk: true,
    notOnEmpty: true,
    current: true,
  },
].filter((m: Method) => !flag("--current") || m.current === true);
const rows: Record<string, unknown>[] = [];
for (const clip of clips) {
  const s = shape(clip.pcm);
  for (const m of methods) {
    const r = await play(clip, m);
    const paused = clip.kind !== "whole" && clip.kind !== "recorded";
    // Closed before the rest came: the person was cut off.
    const cut = r.closedAt < s.end - 50;
    rows.push({
      id: clip.id,
      voice: clip.voice,
      kind: clip.kind,
      text: clip.text,
      method: m.name,
      closedAfterMs: Math.round(r.closedAt - s.end),
      cut,
      pauseMs: paused ? s.gapTo - s.gapFrom : 0,
      sure: r.sure == null ? null : Number(r.sure.toFixed(3)),
      heard: r.heard,
    });
  }
  process.stderr.write(".");
}
process.stderr.write("\n");
writeFileSync(out, JSON.stringify(rows, null, 1));

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))] ?? NaN) : NaN;
};
const kinds = [...new Set(clips.map((c) => c.kind))];
console.log(`| | ${kinds.map((k) => k).join(" | ")} |`);
console.log(`|---|${kinds.map(() => "---").join("|")}|`);
for (const m of methods) {
  const cells = kinds.map((k) => {
    const mine = rows.filter((r) => r.method === m.name && r.kind === k);
    const cut = mine.filter((r) => r.cut).length;
    const closed = mine.filter((r) => !r.cut).map((r) => r.closedAfterMs as number);
    return `${String(cut)}/${String(mine.length)} cut off · median ${String(pct(closed, 0.5))} ms, p90 ${String(pct(closed, 0.9))} ms`;
  });
  console.log(`| ${m.name} | ${cells.join(" | ")} |`);
}
await Promise.all([vad, quick, sure, ending].map((p) => p.close?.() ?? Promise.resolve()));
