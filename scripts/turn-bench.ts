/**
 * Plays recorded turns through the turn-taking as a conversation runs it, on a clock of its
 * own: the voice detector given the microphone 96 ms at a time, captions as they are heard,
 * the turn heard ahead once the sound drops, and the conversation's own rules (turn-taking.ts).
 * Each model's answer lands as long after it was asked as the model took here. Then it says
 * how long each turn took to close after the last word, and which closed while the person
 * was still going. The replay itself is replay.ts.
 *
 *   node scripts/turn-bench.ts <models folder> <recordings folder>...
 *
 * `--current` replays only the rule the conversation has now (as `pnpm eval` does),
 * `--out <file>` says where the turns go (turn-bench.json by default), and `--timings <file>`
 * gives each model a fixed time, so a run repeats exactly (see replay.ts).
 *
 * A folder with a set.json says each clip's kind ("whole", or a pause mid-thought); a folder
 * of WAVs alone is taken as whole turns. Sound is 16 kHz, one channel, 16-bit.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { replayer, timingsFrom, wav, type Clip as Played, type Method } from "./replay.ts";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const out = value("--out") ?? "turn-bench.json";
const timings = value("--timings");
const [dir, ...folders] = args.filter(
  (a, i) => !a.startsWith("--") && args[i - 1] !== "--out" && args[i - 1] !== "--timings",
);
if (!dir || !folders.length) {
  console.error(
    "node scripts/turn-bench.ts <models folder> <recordings folder>... [--current] [--out <file>] [--timings <file>]",
  );
  process.exit(1);
}
const replay = replayer(dir, timings ? { timings: timingsFrom(timings) } : {});

type Clip = Played & { kind: string; text: string };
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

const methods: Method[] = [
  { name: "the pause alone", asks: false },
  { name: "the conversation's rules", asks: true, current: true },
].filter((m: Method) => !flag("--current") || m.current === true);
const rows: Record<string, unknown>[] = [];
for (const clip of clips) {
  const s = shape(clip.pcm);
  for (const m of methods) {
    const r = await replay.play(clip, m);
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
await replay.close();
