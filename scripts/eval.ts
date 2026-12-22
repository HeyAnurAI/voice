/**
 * The voice's evals: the recordings in evals/recordings (ElevenLabs' stock voices, each clip
 * labelled in its set.json) through the rule the conversation has now, every number beside the
 * baseline in evals/baseline.json. Run it before and after changing a model, its pinned hash or
 * a turn-taking rule. Local only: it needs the models (VOICE_DIR, or the shared folder).
 *
 *   pnpm eval            the numbers, beside the baseline
 *   pnpm eval --save     and keep them as the new baseline
 *
 * - The replay (scripts/turn-bench.ts): each line said, then quiet: how soon the turn ends after
 *   the last word, whether it ended while the person was still going, how often it waited long.
 * - Each phrase said over a reply ("mm-hm", "wait, go back"), heard by Parakeet: whether it would
 *   stop the reply (`interrupts`), against whether it should.
 * - Each line of a word or two said after 20 s of quiet, as recorded and as a phone call has it:
 *   how many begin no turn at all (short-words.ts).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { RATE } from "../src/audio.ts";
import { interrupts } from "../src/text.ts";
import { defaultVoiceDir } from "../src/node/engine.ts";
import { parakeet } from "../src/node/models/parakeet.ts";
import { readWav } from "../src/node/wavs.ts";
import { overPhone, unnoticed } from "./short-words.ts";

const root = path.resolve(import.meta.dirname, "..");
const recordings = path.join(root, "evals", "recordings");
const baselineFile = path.join(root, "evals", "baseline.json");
const dir = process.env.VOICE_DIR ?? defaultVoiceDir();
const save = process.argv.includes("--save");
/** What a reply says while the phrases are said over it: none of their words are in it. */
const REPLY =
  "The launch has two risks. The first is the waitlist email, which goes out on Monday, and the second is the load test.";

type Clip = { id: string; kind: string; text: string; stops?: boolean };
const voices = readdirSync(recordings).filter((v) =>
  existsSync(path.join(recordings, v, "set.json")),
);
const sets = Object.fromEntries(
  voices.map((v) => [
    v,
    (JSON.parse(readFileSync(path.join(recordings, v, "set.json"), "utf8")) as { clips: Clip[] })
      .clips,
  ]),
);

// The replay, of the rule the conversation has now.
const replayed = path.join(tmpdir(), `voice-eval-${String(process.pid)}.json`);
process.stderr.write(`Replaying ${String(voices.length)} voices`);
execFileSync(
  process.execPath,
  [
    path.join(root, "scripts", "turn-bench.ts"),
    dir,
    ...voices.map((v) => path.join(recordings, v)),
    "--current",
    "--out",
    replayed,
  ],
  { stdio: ["ignore", "ignore", "inherit"] },
);
type Row = { voice: string; kind: string; closedAfterMs: number | null; cut: boolean };
const rows = JSON.parse(readFileSync(replayed, "utf8")) as Row[];

// The phrases said over a reply, heard as the conversation hears them.
const hearing = parakeet();
const phrases: { voice: string; text: string; heard: string; stops: boolean; should: boolean }[] =
  [];
for (const voice of voices)
  for (const c of sets[voice]?.filter((c) => c.kind === "over-reply") ?? []) {
    const { pcm, rate } = readWav(
      new Uint8Array(readFileSync(path.join(recordings, voice, `${c.id}.wav`))),
    );
    const n = Math.floor((pcm.length * RATE) / rate);
    const sound = Float32Array.from(
      { length: n },
      (_, i) => (pcm[Math.floor((i * rate) / RATE)] ?? 0) / 32768,
    );
    const heard = await hearing.hear(sound, { dir });
    phrases.push({
      voice,
      text: c.text,
      heard,
      stops: interrupts(heard, REPLY),
      should: c.stops === true,
    });
  }
await hearing.close?.();

// The short lines, after a long quiet.
const short = voices.flatMap((v) =>
  (sets[v] ?? [])
    .filter((c) => c.kind === "whole" && c.text.split(" ").length <= 2)
    .map((c) => {
      const { pcm } = readWav(
        new Uint8Array(readFileSync(path.join(recordings, v, `${c.id}.wav`))),
      );
      return Float32Array.from(pcm, (x) => x / 32768);
    }),
);
const [missedHere, missedByPhone] = await Promise.all([
  unnoticed(short, dir),
  unnoticed(short.map(overPhone), dir),
]);
process.stderr.write("\n");

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.min(s.length - 1, Math.round((s.length - 1) * p))] ?? 0) : 0;
};
const of = (kind: string) => rows.filter((r) => r.kind === kind);
const closed = (rs: Row[]) =>
  rs.filter((r) => !r.cut && r.closedAfterMs !== null).map((r) => r.closedAfterMs as number);
const cut = (kind: string) =>
  `${String(of(kind).filter((r) => r.cut).length)}/${String(of(kind).length)}`;
const whole = of("whole");

/** Each number, and how it reads: lower is better for all of them. */
const metrics: Record<string, number | string> = {
  "Whole lines: the turn ends after the last word, median (ms)": pct(closed(whole), 0.5),
  "Whole lines: … p90 (ms)": pct(closed(whole), 0.9),
  "Whole lines cut off": cut("whole"),
  "Whole lines waited on over 2 s": closed(whole).filter((ms) => ms > 2000).length,
  'Paused after "about", "the", "and": cut off': cut("listed"),
  'Paused after other words ("summarize", "box"): cut off': cut("unlisted"),
  'Paused after "um", "uh": cut off': cut("filler"),
  "Paused after a whole sentence: cut off (either is fair)": cut("after-whole"),
  "Listening phrases that stop a reply": `${String(phrases.filter((p) => !p.should && p.stops).length)}/${String(phrases.filter((p) => !p.should).length)}`,
  "Short lines unnoticed after 20 s of quiet": `${String(missedHere)}/${String(short.length)}`,
  "… over a phone": `${String(missedByPhone)}/${String(short.length)}`,
  "Interruptions that don't stop it": `${String(phrases.filter((p) => p.should && !p.stops).length)}/${String(phrases.filter((p) => p.should).length)}`,
};

const base = existsSync(baselineFile)
  ? (JSON.parse(readFileSync(baselineFile, "utf8")) as {
      date: string;
      commit: string;
      metrics: Record<string, number | string>;
    })
  : null;
const num = (v: number | string | undefined) =>
  typeof v === "string" ? Number(v.split("/")[0]) : (v ?? NaN);
const ms = (k: string) => k.endsWith("(ms)");
let worse = 0;
console.log(`\n| | Baseline${base ? ` (${base.date}, ${base.commit})` : ""} | Now | |`);
console.log("|---|---|---|---|");
for (const [k, v] of Object.entries(metrics)) {
  const was = base?.metrics[k];
  const delta = num(v) - num(was);
  // Timings move a little run to run; a count that rises is a regression.
  const bad = was !== undefined && delta > (ms(k) ? 40 : 0) && !k.includes("either is fair");
  const good = was !== undefined && delta < (ms(k) ? -40 : 0);
  if (bad) worse++;
  console.log(
    `| ${k} | ${was === undefined ? "–" : String(was)} | ${String(v)} | ${bad ? "worse" : good ? "better" : ""} |`,
  );
}
const missed = phrases.filter((p) => p.stops !== p.should);
if (missed.length) {
  console.log("\nPhrases the rule gets wrong:");
  for (const p of missed)
    console.log(
      `- ${p.voice}: "${p.text}" heard as "${p.heard}": ${p.stops ? "stops" : "goes on"}`,
    );
}
console.log(
  `\n${String(rows.length)} turns replayed, ${String(phrases.length)} phrases heard; ${worse ? `${String(worse)} worse than the baseline` : "nothing worse than the baseline"}.`,
);
if (save) {
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root })
    .toString()
    .trim();
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(baselineFile, `${JSON.stringify({ date, commit, metrics }, null, 2)}\n`);
  console.log(`Kept as the baseline (evals/baseline.json).`);
}
