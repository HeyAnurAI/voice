/**
 * The turn-taking on real speech: 2,288 recorded turns of real people (eot-bench's English
 * validation set, fetched by real-speech/fetch.ts) replayed through the rule the conversation
 * has now, and scored against the set's own labels for each pause and each true end
 * (real-speech/score.ts). The recordings in evals are synthetic voices with pauses put in by
 * hand; these are people reading out phone numbers, trailing off and starting again.
 *
 *   pnpm eval:real                 every turn, beside the baseline in evals/real-speech
 *   pnpm eval:real --save          and keep the numbers as the new baseline
 *   pnpm eval:real --limit 200     a quick look at 200 turns
 *
 * Each model takes a fixed time (evals/real-speech/timings.json), so a run repeats exactly:
 * `--clock` times them by the clock instead, as `pnpm eval` does. It takes about an hour, in
 * four processes (`--jobs`); `--out <file>` keeps each turn as a line of JSON, and a run that
 * was stopped goes on from it.
 *
 * To try a rule before changing one: `--rules <file>` replays other rules beside the current
 * one and sets each against it (a JSON list of `{ name, asks, pauseMs?, finishedMs?, … }`, see
 * `Method` in replay.ts), and `--half tune` or `--half test` takes one half of the turns, split
 * by their ids. Fit a rule on "tune", then read its numbers off "test".
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultVoiceDir } from "../src/node/engine.ts";
import { replayer, timingsFrom, wav, type Method } from "./replay.ts";
import { LANGUAGES, defaultTurnsDir } from "./real-speech/fetch.ts";
import { cuts, halfOf, mcnemar, metrics, type Turn } from "./real-speech/score.ts";

const root = path.resolve(import.meta.dirname, "..");
const baselineFile = path.join(root, "evals", "real-speech", "baseline.json");
const timingsFile = path.join(root, "evals", "real-speech", "timings.json");
const dir = process.env.VOICE_DIR ?? defaultVoiceDir();

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const lang = value("--lang") ?? "en";
const folder = value("--data") ?? defaultTurnsDir(lang);
const half = value("--half");
const limit = Number(value("--limit") ?? Infinity);
const jobs = Number(value("--jobs") ?? 4);
const clock = flag("--clock");
const save = flag("--save");
const out = value("--out") ?? path.join(tmpdir(), `voice-real-speech-${String(process.pid)}.jsonl`);

if (!LANGUAGES.includes(lang)) {
  console.error(`--lang is one of ${LANGUAGES.join(", ")}.`);
  process.exit(1);
}
if (half !== undefined && half !== "tune" && half !== "test") {
  console.error(`--half is "tune" or "test".`);
  process.exit(1);
}
if (!existsSync(path.join(folder, "turns.json"))) {
  console.error(
    `No turns in ${folder}. Fetch them first:\n  node scripts/real-speech/fetch.ts${lang === "en" ? "" : ` --lang ${lang}`}`,
  );
  process.exit(1);
}
const { turns: every, revision } = JSON.parse(
  readFileSync(path.join(folder, "turns.json"), "utf8"),
) as { turns: Turn[]; revision?: string };
// One half, then every nth turn, so a limit keeps each kind of speaker's share.
const inHalf = every.filter((t) => !half || halfOf(t.id) === half);
const turns = inHalf
  .filter((_, i) => i % Math.max(1, Math.floor(inHalf.length / limit)) === 0)
  .slice(0, limit);

const current: Method = { name: "the conversation's rules", asks: true, current: true };
const others = value("--rules")
  ? (JSON.parse(readFileSync(value("--rules") ?? "", "utf8")) as Method[])
  : [];
const methods = [current, ...others];

/** When each rule ended a turn, as a line of `out`. */
type Row = {
  id: string;
  closed: Record<
    string,
    { atMs: number | null; sure: number | null; asked: number; heard: string }
  >;
};
const rowsOf = (file: string): Row[] =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Row)
    : [];
/** Whether a kept row has every rule asked for now: one from other rules is replayed again. */
const complete = (row: Row) => methods.every((m) => row.closed[m.name] !== undefined);

/** One of the processes: every `jobs`th turn, each written as it is done. */
async function work(shard: number): Promise<void> {
  const file = `${out}.${String(shard)}`;
  const done = new Set(
    rowsOf(file)
      .filter(complete)
      .map((r) => r.id),
  );
  const replay = replayer(dir, clock ? {} : { timings: timingsFrom(timingsFile) });
  for (const turn of turns.filter((_, i) => i % jobs === shard)) {
    if (done.has(turn.id)) continue;
    const clip = { id: turn.id, voice: "eot", pcm: wav(path.join(folder, `${turn.id}.wav`)) };
    const row: Row = { id: turn.id, closed: {} };
    for (const m of methods) {
      const r = await replay.play(clip, m);
      row.closed[m.name] = {
        atMs: Number.isFinite(r.closedAt) ? Math.round(r.closedAt) : null,
        sure: r.sure == null ? null : Number(r.sure.toFixed(3)),
        asked: r.asked,
        heard: r.heard,
      };
    }
    replay.forget();
    writeFileSync(file, `${JSON.stringify(row)}\n`, { flag: "a" });
    process.stderr.write(".");
  }
  await replay.close();
}

if (value("--shard") !== undefined) {
  await work(Number(value("--shard")));
  process.exit(0);
}

// What a stopped run left: the file, and the part each of its processes was writing.
const parts = () => {
  const name = `${path.basename(out)}.`;
  return readdirSync(path.dirname(out))
    .filter((f) => f.startsWith(name) && /^\d+$/.test(f.slice(name.length)))
    .map((f) => path.join(path.dirname(out), f));
};
const before = new Map([out, ...parts()].flatMap(rowsOf).map((r) => [r.id, r]));
for (const part of parts()) rmSync(part);
// Then the rest in `jobs` processes.
const kept = new Map([...before].filter(([, r]) => complete(r)));
for (let shard = 0; shard < jobs; shard++)
  writeFileSync(
    `${out}.${String(shard)}`,
    turns
      .filter((t, i) => i % jobs === shard && kept.has(t.id))
      .map((t) => `${JSON.stringify(kept.get(t.id))}\n`)
      .join(""),
  );
process.stderr.write(
  `Replaying ${String(turns.length)} turns${kept.size ? ` (${String(turns.filter((t) => kept.has(t.id)).length)} kept)` : ""}`,
);
// Each process is told where to write: left out, each would make up a file of its own.
const passed = args.filter((a, i) => a !== "--out" && args[i - 1] !== "--out");
const ended = await Promise.all(
  Array.from(
    { length: jobs },
    (_, shard) =>
      new Promise<number | null>((done) =>
        spawn(
          process.execPath,
          [import.meta.filename, ...passed, "--out", out, "--shard", String(shard)],
          { stdio: ["ignore", "ignore", "inherit"] },
        ).on("exit", done),
      ),
  ),
);
process.stderr.write("\n");
const byId = new Map<string, Row>();
for (let shard = 0; shard < jobs; shard++) {
  for (const r of rowsOf(`${out}.${String(shard)}`)) byId.set(r.id, r);
  rmSync(`${out}.${String(shard)}`, { force: true });
}
const rows = turns.flatMap((t) => byId.get(t.id) ?? []);
// The file keeps the turns this run left out: a run of one half mustn't drop the other.
const chosen = new Set(turns.map((t) => t.id));
const rest = [...before.values()].filter((r) => !chosen.has(r.id));
if (value("--out") !== undefined)
  writeFileSync(out, [...rows, ...rest].map((r) => `${JSON.stringify(r)}\n`).join(""));
if (ended.some((code) => code !== 0) || rows.length < turns.length) {
  console.error(
    `${String(turns.length - rows.length)} turns weren't replayed: a process stopped early.` +
      (value("--out") === undefined ? "" : ` Run it again to go on from ${out}.`),
  );
  process.exit(1);
}

const turnOf = new Map(turns.map((t) => [t.id, t]));
const played = (m: Method) =>
  rows.flatMap((r) => {
    const turn = turnOf.get(r.id);
    const atMs = r.closed[m.name]?.atMs;
    return turn ? [{ turn, closedS: atMs == null ? null : atMs / 1000 }] : [];
  });

const now = metrics(played(current));
// The baseline is of every turn, each model at its fixed time: a part of them, or the clock, isn't it.
const whole = lang === "en" && !half && !Number.isFinite(limit) && !clock;
const base =
  whole && existsSync(baselineFile)
    ? (JSON.parse(readFileSync(baselineFile, "utf8")) as {
        date: string;
        commit: string;
        metrics: Record<string, number | string>;
      })
    : null;
const num = (v: number | string | undefined) =>
  typeof v === "string" ? Number(v.split("/")[0]) : (v ?? NaN);
let worse = 0;
console.log(`\n| | Baseline${base ? ` (${base.date}, ${base.commit})` : ""} | Now | |`);
console.log("|---|---|---|---|");
for (const [k, v] of Object.entries(now)) {
  const was = base?.metrics[k];
  // Nothing moves run to run, so any rise is the rule's doing.
  const bad = was !== undefined && num(v) > num(was);
  const good = was !== undefined && num(v) < num(was);
  if (bad) worse++;
  console.log(
    `| ${k} | ${was === undefined ? "–" : String(was)} | ${String(v)} | ${bad ? "worse" : good ? "better" : ""} |`,
  );
}

if (others.length) {
  const mine = cuts(played(current));
  console.log(
    `\n| Beside the conversation's rules | Whole turns cut off | Saved | Newly cut off | p | Mean wait (ms) |`,
  );
  console.log("|---|---|---|---|---|---|");
  console.log(
    `| ${current.name} | ${String(now["Whole turns cut off"])} | | | | ${String(now["Whole turns: ended after the true end, mean (ms)"])} |`,
  );
  for (const m of others) {
    const theirs = cuts(played(m));
    const ids = [...mine.keys()];
    const saved = ids.filter((id) => mine.get(id) === true && theirs.get(id) === false).length;
    const lost = ids.filter((id) => mine.get(id) === false && theirs.get(id) === true).length;
    const its = metrics(played(m));
    console.log(
      `| ${m.name} | ${String(its["Whole turns cut off"])} | ${String(saved)} | ${String(lost)} | ${mcnemar(saved, lost).toPrecision(2)} | ${String(its["Whole turns: ended after the true end, mean (ms)"])} |`,
    );
  }
  console.log("\np: the exact McNemar test on the turns only one of the two rules cut off.");
}

console.log(
  `\n${String(rows.length)} turns replayed${half ? ` (the "${half}" half)` : ""}` +
    (base
      ? `; ${worse ? `${String(worse)} worse than the baseline` : "nothing worse than the baseline"}.`
      : "."),
);
if (save) {
  if (!whole) {
    console.error("Only every turn at the fixed timings is kept as the baseline.");
    process.exit(1);
  }
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root })
    .toString()
    .trim();
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(
    baselineFile,
    `${JSON.stringify({ date, commit, turns: rows.length, revision, metrics: now }, null, 2)}\n`,
  );
  console.log("Kept as the baseline (evals/real-speech/baseline.json).");
}
