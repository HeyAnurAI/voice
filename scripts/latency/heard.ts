/**
 * How long a reply takes as a listener hears it, set beside what the library says of the same
 * turns. Recorded lines of real people (72 eot-bench turns, evals/heard/lines.json) are played
 * into a loopback sound device; the library's own talk page, in a real Chrome, has that device
 * as its microphone and its speaker, with the browser's echo cancelling on; and a recorder
 * outside the library keeps what the device carried. The agent answers at once
 * (fixed-agent.ts), so no language model's time is in either figure. heard-measure.ts reads
 * the recording; the library's own figure is the `ms` of each `turn` event in the run's log.
 *
 *   pnpm build
 *   node scripts/latency/heard.ts [--out <folder>]     about 15 minutes, and silent
 *   node scripts/latency/heard.ts --measure <folder>   a kept run, measured again
 *   … --kit latency.json                               beside scripts/latency's own test
 *
 * Needs macOS, ffmpeg, Chrome, the BlackHole 2ch loopback device (existential.audio/blackhole;
 * `--device` for another) and the eot-bench turns (`node scripts/real-speech/fetch.ts`). A line
 * that is one of the conversation's own commands ("Bye.") has no reply to time.
 *
 * For the same lines through the library's own test, which starts its clock at the line's last
 * loud sample as `fromLastLoudMs` does here: the run leaves them in `<out>/lines`, so
 *   CI=1 OLLAMA_MODEL=none VOICE_LINES=<out>/lines npx vitest run --config scripts/latency/vitest.config.ts
 * and then `--measure <out> --kit latency.json`.
 */
import { spawn, execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { serve } from "../../dist/node/index.js";
import { readWav } from "../../src/wav.ts";
import { defaultTurnsDir } from "../real-speech/fetch.ts";
import type { Turn } from "../real-speech/score.ts";
import { fixedAgent } from "./fixed-agent.ts";
import { heard, median, type Heard } from "./heard-measure.ts";

const root = path.resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const value = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const device = value("--device") ?? "BlackHole 2ch";
const measureOnly = value("--measure");
const out = path.resolve(
  measureOnly ?? value("--out") ?? mkdtempSync(path.join(tmpdir(), "voice-heard-")),
);
const kit = value("--kit");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A line of the run: its file, the dataset's end-of-turn mark, and when it was started. */
type Line = { file: string; id: string; cohort: string; markS: number };
type Said = Line & { startedAt: number; warmUp: boolean };
type Run = { device: string; recordedFrom: number; said: Said[] };

if (!measureOnly) await run();
report();

/** The lines, each played to the device and answered by the page, with the device recorded. */
async function run(): Promise<void> {
  const data = value("--data") ?? defaultTurnsDir("en");
  if (!existsSync(path.join(data, "turns.json"))) {
    console.error(`No turns in ${data}: fetch them with node scripts/real-speech/fetch.ts.`);
    process.exit(1);
  }
  const turns = new Map(
    (
      JSON.parse(readFileSync(path.join(data, "turns.json"), "utf8")) as { turns: Turn[] }
    ).turns.map((t) => [t.id, t]),
  );
  const ids = (
    JSON.parse(readFileSync(path.join(root, "evals", "heard", "lines.json"), "utf8")) as {
      lines: string[];
    }
  ).lines.slice(0, Number(value("--limit") ?? Infinity));
  mkdirSync(path.join(out, "lines"), { recursive: true });
  mkdirSync(path.join(out, "played"), { recursive: true });
  const lines: Line[] = ids.map((id, i) => {
    const turn = turns.get(id);
    const mark = turn?.spans.find((s) => s.label === "eot");
    if (!turn || !mark) throw new Error(`${id} is not a turn with an end in ${data}.`);
    const file = `w${String(i).padStart(2, "0")}.wav`;
    copyFileSync(path.join(data, `${id}.wav`), path.join(out, "lines", file));
    // What is played, at the device's rate: the measure takes this very sound out of the recording.
    execFileSync("ffmpeg", [
      ...["-hide_banner", "-loglevel", "error", "-y", "-i", path.join(data, `${id}.wav`)],
      ...["-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le", path.join(out, "played", file)],
    ]);
    return { file, id, cohort: turn.cohort, markS: mark.start };
  });

  // The device as ffmpeg's AudioToolbox output numbers it.
  const listed = await new Promise<string>((done) => {
    const p = spawn("ffmpeg", [
      ...["-hide_banner", "-f", "lavfi", "-i", "anullsrc", "-t", "0.1"],
      ...["-f", "audiotoolbox", "-list_devices", "true", "-"],
    ]);
    let text = "";
    p.stderr.on("data", (d: Buffer) => (text += d.toString()));
    p.on("close", () => done(text));
  });
  const index = listed
    .split("\n")
    .find((l) => l.includes(`${device},`))
    ?.match(/\[(\d+)\]/)?.[1];
  if (index === undefined) {
    console.error(`No sound device named ${device}.`);
    process.exit(1);
  }

  const server = await serve({ agent: fixedAgent(), port: 0, log: path.join(out, "log") });
  const browser = await chromium.launch({
    channel: "chrome",
    // Its sound goes to the device: Playwright would mute it.
    ignoreDefaultArgs: ["--mute-audio"],
    args: ["--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  try {
    const page = await browser.newPage();
    let replies = 0;
    page.on("console", (m) => {
      if (m.text().startsWith("[voice] turn")) replies += 1;
    });
    await page.goto(server.url);
    const phase = () => page.evaluate(() => document.getElementById("phase")?.textContent ?? "");
    const until = async (ok: () => boolean | Promise<boolean>, ms: number) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await ok()) return;
    };
    const talk = async () => {
      await page.locator("#talk:not([disabled])").click({ timeout: 180_000 });
      await sleep(3000);
      // The page's own pickers: the device as its microphone and its speaker.
      for (const id of ["microphone", "speaker"]) {
        const picked = await page.evaluate(
          ([select, name]) => {
            const s = document.getElementById(select ?? "") as HTMLSelectElement | null;
            const o = [...(s?.options ?? [])].find((o) => o.textContent.includes(name ?? ""));
            if (!s || !o) return false;
            s.value = o.value;
            s.dispatchEvent(new Event("change", { bubbles: true }));
            return true;
          },
          [id, device],
        );
        if (!picked) throw new Error(`The page has no ${id} named ${device}.`);
      }
      await sleep(3000);
    };
    // No filler words while the agent works: the reply itself is what is timed.
    await page.locator("#talk:not([disabled])").waitFor({ timeout: 180_000 });
    await page.locator("#fillersOn").uncheck();
    await talk();

    const recorder = spawn("ffmpeg", [
      ...["-hide_banner", "-loglevel", "error", "-y", "-f", "avfoundation", "-i", `:${device}`],
      ...["-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", path.join(out, "device.wav")],
    ]);
    const recordedFrom = Date.now();
    await sleep(1500);
    const play = (file: string) =>
      new Promise((done) => {
        spawn("ffmpeg", [
          ...["-hide_banner", "-loglevel", "error", "-i", file],
          ...["-f", "audiotoolbox", "-audio_device_index", index, "-"],
        ]).on("close", done);
      });
    const said: Said[] = [];
    // The first line loads what isn't loaded yet: said twice, and the first not counted.
    for (const [i, line] of [lines[0], ...lines].entries()) {
      if (!line) continue;
      const before = replies;
      const startedAt = Date.now();
      await play(path.join(out, "played", line.file));
      await until(() => replies > before, 15_000);
      // The reply said to its end (or none begun): listening again, or ended by a command.
      await until(async () => ["Listening", ""].includes(await phase()), 20_000);
      await sleep(1800);
      said.push({ ...line, startedAt, warmUp: i === 0 });
      console.log(`${String(i)}/${String(lines.length)} ${line.id}`);
      // A line that is a command ("Bye.") ends the conversation: begun again for the next.
      if ((await phase()) === "") await talk();
    }
    await sleep(1000);
    recorder.stdin.write("q");
    await new Promise((done) => recorder.on("close", done));
    const kept: Run = { device, recordedFrom, said };
    writeFileSync(path.join(out, "run.json"), JSON.stringify(kept, null, 1));
  } finally {
    await browser.close();
    await server.close();
  }
}

/** The recording measured, and each figure beside the library's own. */
function report(): void {
  const { recordedFrom, said } = JSON.parse(
    readFileSync(path.join(out, "run.json"), "utf8"),
  ) as Run;
  const floats = (file: string) => {
    const { pcm, rate } = readWav(new Uint8Array(readFileSync(file)));
    return { sound: Float32Array.from(pcm, (v) => v / 32768), rate };
  };
  const { sound: recording, rate } = floats(path.join(out, "device.wav"));
  // The library's own figure for each turn: its `turn` events, as the run's log kept them.
  const own = readdirSync(path.join(out, "log"))
    .flatMap((f) => readFileSync(path.join(out, "log", f), "utf8").split("\n"))
    .filter((l) => l.includes('"kind":"turn"'))
    .map((l) => JSON.parse(l) as { at: number; ms: number });
  const rows: (Said & { heard: Heard | null; ownMs?: number; replies: number })[] = [];
  for (const [i, line] of said.entries()) {
    if (line.warmUp) continue;
    const next = said[i + 1]?.startedAt;
    const at = (ms: number) => Math.round(((ms - recordedFrom) / 1000) * rate);
    const mine = own.filter((t) => t.at >= line.startedAt && (next === undefined || t.at < next));
    const h = heard(recording, floats(path.join(out, "played", line.file)).sound, rate, {
      // The recorder and the player each take a moment to start: looked for well either side.
      from: at(line.startedAt) - 2 * rate,
      to: at(line.startedAt) + 4 * rate,
      stop: next === undefined ? recording.length : at(next) - rate / 2,
      markS: line.markS,
    });
    rows.push({
      ...line,
      heard: h,
      replies: mine.length,
      ...(mine[0] ? { ownMs: mine[0].ms } : {}),
    });
  }
  writeFileSync(path.join(out, "heard.json"), JSON.stringify(rows, null, 1));

  // A turn counts with one reply, the library's figure for it, and its line surely found.
  const good = rows.flatMap((r) =>
    r.replies === 1 && r.ownMs !== undefined && r.heard && r.heard.sure > 0.9
      ? [{ id: r.id, file: r.file, ownMs: r.ownMs, ...r.heard }]
      : [],
  );
  console.log(`\n${String(good.length)} of ${String(rows.length)} lines timed (${out})`);
  for (const r of rows)
    if (!good.some((g) => g.id === r.id))
      console.log(`  left out: ${r.id}, ${String(r.replies)} replies`);
  const pct = (xs: number[], p: number) =>
    [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] ?? NaN;
  const show = (name: string, of: (r: (typeof good)[number]) => number | null) => {
    const with_ = good.flatMap((r) => {
      const ms = of(r);
      return typeof ms === "number" ? [{ ms, gap: ms - r.ownMs }] : [];
    });
    const gaps = with_.map((r) => r.gap);
    console.log(
      `${name.padEnd(46)} ${String(median(with_.map((r) => r.ms))).padStart(5)} ms` +
        `   over the library's own, a turn: ${String(median(gaps))} ms` +
        ` (${String(pct(gaps, 0.1))} to ${String(pct(gaps, 0.9))})`,
    );
  };
  console.log(
    `${"the library's own figure, median".padEnd(46)} ${String(median(good.map((r) => r.ownMs))).padStart(5)} ms`,
  );
  console.log("heard, median, from the voice's end taken as:");
  show("  its last speech frame, by the reply's rule", (r) => r.sameRuleMs);
  show("  the last sample at 3% of the line's peak", (r) => r.fromLastLoudMs);
  show("  the dataset's end-of-turn mark", (r) => r.fromMarkMs);

  if (!kit) return;
  // scripts/latency's own test on the same lines: its clock starts at the last loud sample too.
  const tested = new Map(
    (
      JSON.parse(readFileSync(kit, "utf8")) as { rows: { line: string; fromLastWordMs: number }[] }
    ).rows.map((r) => [r.line, r.fromLastWordMs]),
  );
  const both = good.flatMap((r) => {
    const ms = tested.get(r.file);
    return ms === undefined ? [] : [{ test: ms, heard: r.fromLastLoudMs }];
  });
  const gaps = both.map((r) => r.heard - r.test);
  console.log(
    `\nscripts/latency's test on ${String(both.length)} of these lines: median ${String(median(both.map((r) => r.test)))} ms;` +
      ` heard, by the same end: ${String(median(both.map((r) => r.heard)))} ms;` +
      ` heard later, a line: ${String(median(gaps))} ms (${String(pct(gaps, 0.1))} to ${String(pct(gaps, 0.9))})`,
  );
}
