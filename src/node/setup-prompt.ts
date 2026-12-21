import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { emitKeypressEvents } from "node:readline";
import { mb } from "../downloads.ts";
import { bytesIn } from "./fetch-to.ts";
import { SETUPS, setupBytes, type Setup } from "./setups.ts";

const FILE = "voice-setup.json";
const tilde = (dir: string) =>
  dir.startsWith(homedir()) ? `~${dir.slice(homedir().length)}` : dir;

/** The setup picked before in this folder, if one was. */
export async function savedSetup(dir: string): Promise<Setup | null> {
  try {
    const { setup } = JSON.parse(await readFile(path.join(dir, FILE), "utf8")) as {
      setup?: string;
    };
    return SETUPS.some((s) => s.setup === setup) ? (setup as Setup) : null;
  } catch {
    return null;
  }
}

export async function saveSetup(dir: string, setup: Setup): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, FILE), `${JSON.stringify({ setup })}\n`);
}

/**
 * Whether any model is in the folder already: someone who ran it before isn't asked. Only
 * models count, not the setup file or the folder's own records (its dot-folders).
 */
export async function hasModels(dir: string): Promise<boolean> {
  const names = await readdir(dir).catch(() => [] as string[]);
  for (const name of names)
    if (!name.startsWith(".") && name !== FILE && (await bytesIn(path.join(dir, name))) > 0)
      return true;
  return false;
}

/** The question, with `at` the setup the arrow is on; no line wider than `width`, so none wraps. */
export function setupLines(at: number, dir: string, colour = false, width = Infinity): string[] {
  const c = (code: string, s: string) => (colour ? `\x1b[${code}m${s}\x1b[0m` : s);
  const cut = (s: string) => (s.length > width ? `${s.slice(0, Math.max(0, width - 1))}…` : s);
  const shown = SETUPS.filter((s) => s.offered);
  const name = Math.max(...shown.map((s) => s.label.length));
  const title = "Which voice setup?";
  const keys = "↑↓ to choose · Enter to start";
  return [
    title.length + 2 + keys.length > width
      ? c("1", cut(title))
      : `${c("1", title)}  ${c("2", keys)}`,
    "",
    ...shown.map((s, i) => {
      const line = cut(
        `  ${s.label.padEnd(name)}  ${mb(setupBytes(s.setup)).padStart(6)}  ${s.about}`,
      ).slice(2);
      return i === at ? `${c("36", "❯")} ${c("1;36", line)}` : `  ${c("2", line)}`;
    }),
    "",
    c("2", cut(`Downloaded once into ${tilde(dir)}.`)),
    c("2", cut("Change any model later on the page, or run again with --setup.")),
  ];
}

type Key = { name?: string; ctrl?: boolean; sequence?: string };

const OFFERED = () => SETUPS.filter((s) => s.offered);

/** Asks which setup, with the arrow keys (or 1-3) and Enter; Recommended unless they move. */
export function askSetup(
  dir: string,
  input: NodeJS.ReadStream = process.stdin,
  out: NodeJS.WriteStream = process.stdout,
): Promise<Setup> {
  let at = 0;
  let drawn = 0;
  const draw = () => {
    if (drawn) out.write(`\x1b[${String(drawn)}A`);
    const lines = setupLines(at, dir, true, (out.columns || 80) - 1);
    for (const l of lines) out.write(`\x1b[2K${l}\n`);
    drawn = lines.length;
  };
  return new Promise((resolve) => {
    draw();
    // Keys typed before the question was shown aren't an answer to it.
    const from = Date.now() + 250;
    emitKeypressEvents(input);
    input.setRawMode(true);
    input.resume();
    const end = () => {
      input.off("keypress", onKey);
      input.setRawMode(false);
      input.pause();
    };
    const onKey = (_: string | undefined, key: Key) => {
      const n = key.sequence && /^[1-9]$/.test(key.sequence) ? Number(key.sequence) : 0;
      if (
        (key.ctrl && (key.name === "c" || key.name === "d")) ||
        key.name === "escape" ||
        key.name === "q"
      ) {
        // Nothing chosen, nothing started.
        end();
        process.exit(130);
      }
      if (Date.now() < from) return;
      if (key.name === "up" || key.name === "k")
        at = (at + OFFERED().length - 1) % OFFERED().length;
      else if (key.name === "down" || key.name === "j") at = (at + 1) % OFFERED().length;
      else if (n && n <= OFFERED().length) at = n - 1;
      else if (key.name === "return" || key.name === "enter") {
        end();
        out.write("\n");
        resolve((OFFERED()[at] ?? OFFERED()[0])?.setup ?? "recommended");
        return;
      }
      draw();
    };
    input.on("keypress", onKey);
  });
}
