import { spawn } from "node:child_process";
import type { Agent, ReplyEvent } from "../types.ts";

/** A run of a command, begun: `ask` gives it its input and streams what it prints. */
export type CommandRun = {
  /** Its stdin, then its stdout as it is written; once only. */
  ask: (input: string, signal: AbortSignal) => AsyncIterable<string | ReplyEvent>;
  /** Stops it, and whatever it started. */
  stop: () => void;
  /** Whether it is still running and has not been asked. */
  waiting: () => boolean;
  /** Resolves when it has ended. */
  ended: Promise<number | null>;
};

/**
 * Runs `command` in a shell now, before its input is known: a tool that takes a moment to
 * start has started by the time there is a line for it.
 */
export function startCommand(command: string, options: { cwd?: string } = {}): CommandRun {
  const windows = process.platform === "win32";
  const child = spawn(command, {
    shell: true,
    // Its own process group, so a stop reaches what the shell started too.
    detached: !windows,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    ...(options.cwd ? { cwd: options.cwd } : {}),
  });
  const stop = () => {
    if (child.exitCode !== null || child.pid === undefined) return;
    try {
      // On Windows the shell's whole tree, or the agent it started runs on.
      if (windows)
        spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      else process.kill(-child.pid, "SIGTERM");
    } catch {
      // Already gone.
    }
  };
  // What it says went wrong, still shown where the server runs, and kept to say aloud.
  let errors = "";
  child.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
    errors = (errors + chunk.toString("utf8")).slice(-4000);
  });
  const ended = new Promise<number | null>((resolve) => {
    child.on("close", resolve);
    child.on("error", () => {
      resolve(null);
    });
  });
  child.stdin.on("error", () => undefined);
  child.stdout.setEncoding("utf8");
  let asked = false;
  return {
    stop,
    ended,
    waiting: () => !asked && child.exitCode === null && child.signalCode === null,
    ask: (input, signal) => ({
      async *[Symbol.asyncIterator]() {
        asked = true;
        if (signal.aborted) {
          stop();
          return;
        }
        signal.addEventListener("abort", stop, { once: true });
        child.stdin.end(input);
        let said = false;
        try {
          // Left early (the answer was over before the run was), the run still ends by itself.
          for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
            said ||= (chunk as string).trim() !== "";
            yield chunk as string;
          }
          const code = await ended;
          // It failed without a word: why, so the person hears it rather than nothing.
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the signal can abort while the run goes on
          if (!said && code !== 0 && !signal.aborted)
            yield { kind: "error" as const, message: why(errors) };
        } finally {
          child.stdout.resume();
          void ended.then(() => {
            signal.removeEventListener("abort", stop);
          });
        }
      },
    }),
  };
}

/**
 * Any command-line tool as the agent: each line is a run of `command` in a shell, the
 * line on its stdin and its stdout said as it is written ("claude -p", "ollama run
 * llama3"). Stopping the answer stops the run, and whatever it started. A run has no
 * memory of the one before unless the tool keeps it.
 */
export function commandAgent(command: string, options: { cwd?: string } = {}): Agent {
  return (line, { signal }) => ({
    async *[Symbol.asyncIterator]() {
      if (signal.aborted) return;
      yield* startCommand(command, options).ask(`${line}\n`, signal);
    },
  });
}

/** The last thing a tool said went wrong, as plain words: colours out, one line. */
function why(errors: string): string {
  const lines = errors
    // eslint-disable-next-line no-control-regex -- the escape that starts a terminal colour
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return (lines.at(-1) ?? "it stopped with an error.").slice(0, 300);
}
