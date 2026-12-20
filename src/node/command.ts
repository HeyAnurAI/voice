import { spawn } from "node:child_process";
import type { Agent } from "../conversation.ts";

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
      signal.addEventListener("abort", stop, { once: true });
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
      child.stdin.end(`${line}\n`);
      child.stdout.setEncoding("utf8");
      let said = false;
      try {
        for await (const chunk of child.stdout) {
          said ||= (chunk as string).trim() !== "";
          yield chunk as string;
        }
        const code = await ended;
        // It failed without a word: why, so the person hears it rather than nothing.
        if (!said && code !== 0 && !signal.aborted)
          yield { kind: "error" as const, message: why(errors) };
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },
  });
}

/** The last thing a tool said went wrong, as plain words: colours out, one line. */
function why(errors: string): string {
  const lines = errors
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return (lines.at(-1) ?? "it stopped with an error.").slice(0, 300);
}
