/**
 * The latency run's turns (latency.json) as a table: each stage's median and p90.
 *
 *   node scripts/latency/table.ts [latency.json]
 */
import { readFileSync } from "node:fs";

type Row = Record<string, number | string | boolean | undefined>;
const { rows, skipped } = JSON.parse(readFileSync(process.argv[2] ?? "latency.json", "utf8")) as {
  rows: Row[];
  skipped: string[];
};

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.round((s.length - 1) * p))] ?? NaN;
};
const of = (get: (r: Row) => unknown) =>
  rows.map(get).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
const secs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const line = (what: string, xs: number[]) =>
  `| ${what} | ${secs(pct(xs, 0.5))} | ${secs(pct(xs, 0.9))} |`;
const n = (k: string) => (r: Row) => r[k];

console.log(
  `${String(rows.length)} turns timed; no reply to time: ${skipped.join(", ") || "none"}\n`,
);
console.log("| | Median | p90 |");
console.log("|---|---|---|");
console.log(line("**From the last word to the reply's first sound**", of(n("fromLastWordMs"))));
console.log(line("Waiting for the turn to end", of(n("pauseMs"))));
console.log(line("Hearing the turn (during that wait)", of(n("hearingTookMs"))));
console.log(line("The agent's first word", of(n("firstWordsMs"))));
console.log(line("The agent's first sentence", of(n("agentMs"))));
console.log(line("Its first sound, once the sentence is written", of(n("voiceMs"))));
console.log(
  line(
    "Hearing + first word + first sound (Micdrop's sum)",
    of((r) =>
      [r.hearingTookMs, r.firstWordsMs, r.voiceMs].every((v) => typeof v === "number")
        ? (r.hearingTookMs as number) + (r.firstWordsMs as number) + (r.voiceMs as number)
        : undefined,
    ),
  ),
);
