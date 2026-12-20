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
        stdio: ["pipe", "pipe", "inherit"],
        ...(options.cwd ? { cwd: options.cwd } : {}),
      });
      const stop = () => {
        if (child.exitCode !== null || child.pid === undefined) return;
        try {
          if (windows) child.kill();
          else process.kill(-child.pid, "SIGTERM");
        } catch {
          // Already gone.
        }
      };
      signal.addEventListener("abort", stop, { once: true });
      child.on("error", () => undefined);
      child.stdin.on("error", () => undefined);
      child.stdin.end(`${line}\n`);
      child.stdout.setEncoding("utf8");
      try {
        for await (const chunk of child.stdout) yield chunk as string;
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },
  });
}
