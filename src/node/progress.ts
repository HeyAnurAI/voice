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
  sentence,
  settled,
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
  const lines = [
    `${c("1", "Getting the voice models")}, once: ${mb(total)} into`,
    c("2", tilde(status.dir)),
    "",
  ];
  for (const d of status.downloads) {
    const head = `  ${d.label.padEnd(name)}  ${c("2", PURPOSE[d.role].padEnd(20))}`;
    if (d.state === "failed" || d.state === "unavailable") {
      lines.push(
        `${head}${d.state === "failed" ? c("31", "failed") : c("2", "not available here")}`,
      );
      if (d.error) lines.push(`    ${c(d.state === "failed" ? "31" : "2", failure(d.error))}`);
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
          : `${String(Math.round(d.got / 1e6))} / ${mb(d.total)}`.padStart(13);
    lines.push(`${head}${bar} ${size}`);
  }
  lines.push("", `  ${[`${mb(got)} of ${mb(total)}`, left].filter(Boolean).join(" · ")}`);
  const talk = canTalk(status);
  lines.push(`  ${talk.startsWith("You can talk now") ? c("32", talk) : talk}`);
  return lines;
}

/** What is left once nothing more is coming: what is here, what isn't, and whether they can talk. */
export function endLines(status: EngineStatus): string[] {
  const here = status.downloads.filter((d) => d.state === "here");
  const not = status.downloads.filter((d) => d.state !== "here");
  const bytes = here.reduce((sum, d) => sum + d.total, 0);
  return [
    not.length
      ? `The voice models are here (${mb(bytes)}), but not ${not.map((d) => d.label).join(", ")}: ${not.map((d) => `${sentence(failure(d.error ?? ""))} ${meanwhile(d)}`).join(" ")}`
      : `The voice models are here: ${mb(bytes)} in ${tilde(status.dir)}`,
    canTalk(status),
  ];
}

/** Lines no wider than the window: a wrapped line would throw the redraw out. */
const clip = (line: string, width: number) => {
  // eslint-disable-next-line no-control-regex
  const plain = line.replace(/\x1b\[[0-9;]*m/g, "");
  return plain.length <= width ? line : `${plain.slice(0, Math.max(0, width - 1))}…`;
};

/**
 * Shows the models' download until nothing more is coming: a block redrawn in place in a
 * terminal big enough for it; else, and where output is piped, a line as each model starts,
 * at each quarter and when it ends. Stops itself.
 */
export function showDownloads(engine: VoiceEngine, out: NodeJS.WriteStream = process.stdout) {
  // The block needs room: 80 columns, and rows for five models with a failure each.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-conversion, @typescript-eslint/no-unnecessary-condition -- piped, out has no isTTY, columns or rows
  const live = !!out.isTTY && (out.columns ?? 0) >= 80 && (out.rows ?? 0) >= 24;
  let drawn = 0;
  let shown = false;
  let samples: { at: number; got: number }[] = [];
  const said = new Map<string, string>();
  const say = (line: string) => out.write(`${line}\n`);
  const tick = async () => {
    const now = await engine.status();
    const coming = downloading(now);
    if (!shown && !coming) {
      // Nothing to fetch, or not started yet: stop once nothing more will come.
      if (now.on && settled(now)) clearInterval(timer);
      return;
    }
    const { got, total } = totals(now.downloads);
    samples = sampled(samples, Date.now(), got);
    const done = !coming;
    if (live) {
      const width = out.columns - 1;
      const lines = (
        done ? endLines(now) : progressLines(now, timeLeft(samples, total - got), true)
      ).map((l) => clip(l, width));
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
          d.state === "failed" || d.state === "unavailable"
            ? `${d.label}: ${d.state === "failed" ? "failed" : "not available here"}: ${sentence(failure(d.error ?? ""))} ${meanwhile(d)}`
            : `${d.label}: ${d.state === "here" ? `here (${mb(d.total)})` : quarter}`,
        );
      }
      if (done) for (const l of endLines(now)) say(l);
    }
    shown = true;
    if (done) clearInterval(timer);
  };
  const timer = setInterval(() => void tick().catch(() => undefined), live ? 500 : 2000);
  return () => {
    clearInterval(timer);
  };
}
