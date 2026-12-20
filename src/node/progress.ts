import { homedir } from "node:os";
import type { EngineStatus } from "../catalog.ts";
import {
  canTalk,
  downloading,
  failure,
  mb,
  meanwhile,
  PURPOSE,
  sampled,
  timeLeft,
  totals,
} from "../downloads.ts";
import type { VoiceEngine } from "./engine.ts";

const BAR = 14;
const tilde = (dir: string) =>
  dir.startsWith(homedir()) ? `~${dir.slice(homedir().length)}` : dir;

/** The download as lines for a terminal: each model's bar, how much is left, and whether they can talk. */
export function progressLines(status: EngineStatus, left: string | null, colour = false): string[] {
  const c = (code: string, s: string) => (colour ? `\x1b[${code}m${s}\x1b[0m` : s);
  const { got, total } = totals(status.downloads);
  const name = Math.max(...status.downloads.map((d) => d.label.length));
  const lines = [`Getting the voice models, once: ${mb(total)} into`, tilde(status.dir), ""];
  for (const d of status.downloads) {
    const head = `  ${d.label.padEnd(name)}  ${PURPOSE[d.role].padEnd(20)}`;
    if (d.state === "failed") {
      lines.push(`${head}${c("31", "failed")}`);
      lines.push(`    ${c("31", failure(d.error ?? ""))}`);
      lines.push(`    ${c("2", meanwhile(d))}`);
      continue;
    }
    const filled = Math.round((d.got / d.total) * BAR);
    const bar = c("34", "█".repeat(filled)) + c("2", "░".repeat(BAR - filled));
    const size =
      d.state === "here"
        ? `${mb(d.total).padStart(13)} ${c("32", "✓")}`
        : d.state === "waiting"
          ? `${mb(d.total).padStart(13)} ${c("2", "waiting")}`
          : `${`${String(Math.round(d.got / 1e6))} / ${mb(d.total)}`.padStart(13)}`;
    lines.push(`${head}${bar} ${size}`);
  }
  lines.push("", `  ${[`${mb(got)} of ${mb(total)}`, left].filter(Boolean).join(" · ")}`);
  lines.push(`  ${canTalk(status)}`);
  return lines;
}

/**
 * Shows the models' download until it is done: a block redrawn in place in a terminal; a line
 * as each model starts, at each quarter and when it ends where output is piped. Stops itself.
 */
export function showDownloads(engine: VoiceEngine, out: NodeJS.WriteStream = process.stdout) {
  const live = out.isTTY;
  let drawn = 0;
  let shown = false;
  let samples: { at: number; got: number }[] = [];
  const said = new Map<string, string>();
  const say = (line: string) => out.write(`${line}\n`);
  const tick = async () => {
    const now = await engine.status();
    if (!shown && !downloading(now)) {
      // Nothing to fetch, or not started yet: stop once every model is here.
      if (now.on && now.downloads.every((d) => d.state === "here")) clearInterval(timer);
      return;
    }
    const { got, total } = totals(now.downloads);
    samples = sampled(samples, Date.now(), got);
    const done = now.downloads.every((d) => d.state === "here");
    if (live) {
      const lines = done
        ? [`The voice models are here: ${mb(total)} in ${tilde(now.dir)}`, canTalk(now)]
        : progressLines(now, timeLeft(samples, total - got), true);
      // Up to where the block began, then each line written over.
      if (drawn) out.write(`\x1b[${String(drawn)}A`);
      for (const l of lines) out.write(`\x1b[2K${l}\n`);
      // A shorter block: the lines left below are cleared, and the cursor goes back up after it.
      const extra = Math.max(0, drawn - lines.length);
      for (let i = 0; i < extra; i++) out.write("\x1b[2K\n");
      if (extra) out.write(`\x1b[${String(extra)}A`);
      drawn = lines.length;
    } else {
      if (!shown) say(`Getting the voice models (${mb(total)}) into ${now.dir}`);
      for (const d of now.downloads) {
        const quarter =
          d.state === "getting" ? `${String(Math.floor((d.got / d.total) * 4) * 25)}%` : d.state;
        if (said.get(d.role) === quarter || (d.state === "waiting" && !said.has(d.role))) continue;
        said.set(d.role, quarter);
        say(
          d.state === "failed"
            ? `${d.label}: failed: ${failure(d.error ?? "")}. ${meanwhile(d)}`
            : `${d.label}: ${d.state === "here" ? `here (${mb(d.total)})` : quarter}`,
        );
      }
      if (done) say(`The voice models are here: ${mb(total)} in ${now.dir}`);
    }
    shown = true;
    if (done) clearInterval(timer);
  };
  const timer = setInterval(() => void tick().catch(() => undefined), live ? 500 : 2000);
  return () => {
    clearInterval(timer);
  };
}
