/**
 * The latency run's turns as a table: each stage's median and p90 across every file given, then
 * each file's end to end (one file a voice).
 *
 *   node scripts/latency/table.ts latency.json [more.json…]
 */
import { readFileSync } from "node:fs";
import path from "node:path";

type Row = Record<string, number | string | boolean | undefined>;
type Run = { rows: Row[]; skipped: string[] };
const files = process.argv.slice(2);
if (!files.length) files.push("latency.json");
const runs = files.map((f) => ({
  name: path.basename(f, ".json"),
  ...(JSON.parse(readFileSync(f, "utf8")) as Run),
}));
const rows = runs.flatMap((r) => r.rows);

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.round((s.length - 1) * p))] ?? NaN;
};
const of = (from: Row[], get: (r: Row) => unknown) =>
  from.map(get).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
const secs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const line = (what: string, xs: number[]) =>
  `| ${what} | ${secs(pct(xs, 0.5))} | ${secs(pct(xs, 0.9))} |`;
const n = (k: string) => (r: Row) => r[k];
const sum = (r: Row) =>
  [r.hearingTookMs, r.firstWordsMs, r.voiceMs].every((v) => typeof v === "number")
    ? (r.hearingTookMs as number) + (r.firstWordsMs as number) + (r.voiceMs as number)
    : undefined;

console.log(
  `${String(rows.length)} turns timed, ${String(runs.length)} voices; no reply to time (commands): ${String(runs.reduce((a, r) => a + r.skipped.length, 0))}\n`,
);
console.log("| | Median | p90 |");
console.log("|---|---|---|");
console.log(
  line("**From the last word to the reply's first sound**", of(rows, n("fromLastWordMs"))),
);
console.log(line("Waiting for the turn to end", of(rows, n("pauseMs"))));
console.log(line("Hearing the turn (during that wait)", of(rows, n("hearingTookMs"))));
console.log(line("The agent's first word", of(rows, n("firstWordsMs"))));
console.log(line("The agent's first sentence", of(rows, n("agentMs"))));
console.log(line("Its first sound, once the sentence is written", of(rows, n("voiceMs"))));
console.log(line("Hearing + first word + first sound (Micdrop's sum)", of(rows, sum)));
if (runs.length > 1) {
  console.log("\n| Voice | Turns | From the last word, median | p90 |");
  console.log("|---|---|---|---|");
  for (const r of runs) {
    const xs = of(r.rows, n("fromLastWordMs"));
    console.log(
      `| ${r.name} | ${String(xs.length)} | ${secs(pct(xs, 0.5))} | ${secs(pct(xs, 0.9))} |`,
    );
  }
}
