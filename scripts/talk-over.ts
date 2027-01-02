/**
 * Talking over a reply, with real voices: what 22 people in six recorded meetings said over one
 * another (the AMI Meeting Corpus, fetched by talk-over/fetch.ts), heard as the conversation
 * hears a person over a reply, and put to the rule that decides whether the reply stops
 * (`interrupts`). `pnpm eval` does the same with synthetic voices saying chosen phrases; these
 * are people's own "yeah" and "mm-hmm", and their own cutting in.
 *
 *   node scripts/talk-over/fetch.ts    once: 850 MB, into the models folder
 *   node scripts/talk-over.ts          every clip, beside the baseline in evals/talk-over
 *   node scripts/talk-over.ts --save   and keep the numbers as the new baseline
 *
 * A backchannel is right when the reply goes on, an interruption when it stops. The
 * backchannels are the corpus's own label; the interruptions are chosen here by timing and
 * nobody listened to them (talk-over/ami.ts), so read their share as a floor: agreement said
 * at length counts against the rule, though the reply going on may be what a person would want.
 * Each share is also given by the corpus's transcript, which says how much of a miss is the
 * hearing's and how much the rule's. `--out <file>` keeps every clip's row; `--data <folder>`
 * is where the meetings are.
 *
 * The speech is between people in a meeting, not to an agent, and each clip is heard alone:
 * in a live conversation the reply's own sound is in the microphone too.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RATE } from "../src/audio.ts";
import { interrupts } from "../src/text.ts";
import { defaultVoiceDir } from "../src/node/engine.ts";
import { parakeet } from "../src/node/models/parakeet.ts";
import { readWav } from "../src/wav.ts";
import { actsOf, clipOf, headsetsOf, saidOver, typesOf } from "./talk-over/ami.ts";
import { MEETINGS, defaultAmiDir } from "./talk-over/fetch.ts";

const root = path.resolve(import.meta.dirname, "..");
const baselineFile = path.join(root, "evals", "talk-over", "baseline.json");
const dir = process.env.VOICE_DIR ?? defaultVoiceDir();
const args = process.argv.slice(2);
const value = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const folder = value("--data") ?? defaultAmiDir();
const out = value("--out");
const save = args.includes("--save");
/** What the reply says while each clip is said over it, as in eval.ts: none of their words are in it. */
const REPLY =
  "The launch has two risks. The first is the waitlist email, which goes out on Monday, and the second is the load test.";

const annotations = path.join(folder, "annotations");
if (!existsSync(path.join(annotations, "ontologies", "da-types.xml"))) {
  console.error(`No meetings in ${folder}: fetch them with node scripts/talk-over/fetch.ts.`);
  process.exit(1);
}
const text = (...parts: string[]) => readFileSync(path.join(annotations, ...parts), "latin1");
const types = typesOf(text("ontologies", "da-types.xml"));
const headsets = headsetsOf(text("corpusResources", "meetings.xml"));

type Row = {
  id: string;
  what: "backchannel" | "interruption";
  kind: string | undefined;
  person: string;
  text: string;
  heard: string;
  stops: boolean;
  stopsByTranscript: boolean;
};
const hearing = parakeet();
const rows: Row[] = [];
let leftOut = 0;
for (const meeting of MEETINGS) {
  const speakers = readdirSync(path.join(annotations, "dialogueActs"))
    .filter((f) => f.startsWith(`${meeting}.`) && f.endsWith(".dialog-act.xml"))
    .map((f) => f.split(".")[1] ?? "")
    .sort();
  const acts = speakers.flatMap((s) =>
    actsOf(
      meeting,
      s,
      text("dialogueActs", `${meeting}.${s}.dialog-act.xml`),
      text("words", `${meeting}.${s}.words.xml`),
      types,
    ),
  );
  // Each speaker's own headset, read when first needed.
  const sounds = new Map<number, { sound: Float32Array; rate: number }>();
  for (const over of saidOver(acts)) {
    const worn = headsets.get(`${meeting} ${over.speaker}`);
    if (!worn) throw new Error(`No headset for ${meeting} ${over.speaker}.`);
    let headset = sounds.get(worn.channel);
    if (!headset) {
      const file = path.join(folder, "audio", `${meeting}.Headset-${String(worn.channel)}.wav`);
      const { pcm, rate } = readWav(new Uint8Array(readFileSync(file)));
      headset = { sound: Float32Array.from(pcm, (v) => v / 32768), rate };
      sounds.set(worn.channel, headset);
    }
    if (headset.rate !== RATE) throw new Error(`${meeting} is at ${String(headset.rate)} Hz.`);
    const said = acts.filter((a) => a.speaker === over.speaker).flatMap((a) => a.words);
    const clip = clipOf(over, headset.sound, headset.rate, said);
    if (!clip) {
      leftOut += 1;
      continue;
    }
    const heard = await hearing.hear(headset.sound.slice(clip.from, clip.to), { dir });
    rows.push({
      id: `${meeting}.${over.speaker}.${String(Math.round(over.start * 100)).padStart(6, "0")}`,
      what: over.what,
      kind: over.kind,
      person: worn.person,
      text: clip.text,
      heard,
      stops: interrupts(heard, REPLY),
      stopsByTranscript: interrupts(clip.text, REPLY),
    });
  }
  process.stderr.write(`${meeting} `);
}
process.stderr.write("\n");
await hearing.close?.();
if (out) writeFileSync(out, JSON.stringify(rows, null, 1));

/** Wilson's 95% interval on k of n, as percentages. */
function interval(k: number, n: number): string {
  const z = 1.96;
  const p = k / n;
  const mid = p + (z * z) / (2 * n);
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const pct = (x: number) => ((100 * x) / (1 + (z * z) / n)).toFixed(1);
  return `${pct(mid - half)}% to ${pct(mid + half)}%`;
}
const of = (what: Row["what"]) => rows.filter((r) => r.what === what);
const count = (rs: Row[], by: "stops" | "stopsByTranscript") =>
  `${String(rs.filter((r) => r[by]).length)}/${String(rs.length)}`;
const metrics: Record<string, string> = {
  "Backchannels that stop a reply": count(of("backchannel"), "stops"),
  "Backchannels that stop a reply, by the corpus's transcript": count(
    of("backchannel"),
    "stopsByTranscript",
  ),
  "Interruptions that stop a reply": count(of("interruption"), "stops"),
  "Interruptions that stop a reply, by the corpus's transcript": count(
    of("interruption"),
    "stopsByTranscript",
  ),
};
const base = existsSync(baselineFile)
  ? (JSON.parse(readFileSync(baselineFile, "utf8")) as {
      date: string;
      commit: string;
      metrics: Record<string, string>;
    })
  : null;
console.log(`\n| | Baseline${base ? ` (${base.date}, ${base.commit})` : ""} | Now | 95% |`);
console.log("|---|---|---|---|");
for (const [k, v] of Object.entries(metrics)) {
  const [stopped, all] = v.split("/").map(Number);
  console.log(`| ${k} | ${base?.metrics[k] ?? "–"} | ${v} | ${interval(stopped ?? 0, all ?? 1)} |`);
}
const wrong = rows.filter((r) => r.stops !== (r.what === "interruption"));
if (wrong.length) {
  console.log("\nClips the rule gets wrong:");
  for (const r of wrong)
    console.log(
      `- ${r.what}, "${r.text}" heard as "${r.heard}": ${r.stops ? "stops" : "goes on"}` +
        (r.stopsByTranscript === r.stops ? " (by the transcript too)" : ""),
    );
}
console.log(
  `\n${String(rows.length)} clips of ${String(new Set(rows.map((r) => r.person)).size)} people heard; ` +
    `${String(leftOut)} left out, the speaker not clearly the loudest on their own headset.`,
);
if (save) {
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root })
    .toString()
    .trim();
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(baselineFile, `${JSON.stringify({ date, commit, metrics }, null, 2)}\n`);
  console.log("Kept as the baseline (evals/talk-over/baseline.json).");
}
