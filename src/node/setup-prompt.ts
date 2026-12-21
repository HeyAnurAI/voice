import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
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

/** Whether any model is in the folder already: someone who ran it before isn't asked. */
export const hasModels = async (dir: string) => (await bytesIn(dir)) > 0;

/** The question, with `at` the setup the arrow is on. */
export function setupLines(at: number, dir: string, colour = false): string[] {
  const c = (code: string, s: string) => (colour ? `\x1b[${code}m${s}\x1b[0m` : s);
  const name = Math.max(...SETUPS.map((s) => s.label.length));
  return [
    `${c("1", "Which voice setup?")}  ${c("2", "↑↓ to choose · Enter to start")}`,
    "",
    ...SETUPS.map((s, i) => {
      const line = `${s.label.padEnd(name)}  ${mb(setupBytes(s.setup)).padStart(6)}  ${s.about}`;
      return i === at ? `${c("36", "❯")} ${c("1;36", line)}` : `  ${c("2", line)}`;
    }),
    "",
    c("2", `Downloaded once into ${tilde(dir)}.`),
    c("2", "Change any model later on the page, or run again with --setup."),
  ];
}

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
    const lines = setupLines(at, dir, true);
    for (const l of lines) out.write(`\x1b[2K${l}\n`);
    drawn = lines.length;
  };
  return new Promise((resolve) => {
    draw();
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    const onKey = (key: string) => {
      if (key === "\u0003") {
        // Ctrl-C: nothing chosen, nothing started.
        input.setRawMode(false);
        process.exit(130);
      }
      if (key === "\x1b[A" || key === "k") at = (at + SETUPS.length - 1) % SETUPS.length;
      else if (key === "\x1b[B" || key === "j") at = (at + 1) % SETUPS.length;
      else if (/^[1-9]$/.test(key) && Number(key) <= SETUPS.length) at = Number(key) - 1;
      else if (key === "\r" || key === "\n") {
        input.off("data", onKey);
        input.setRawMode(false);
        input.pause();
        out.write("\n");
        resolve((SETUPS[at] ?? SETUPS[0])?.setup ?? "recommended");
        return;
      }
      draw();
    };
    input.on("data", onKey);
  });
}
