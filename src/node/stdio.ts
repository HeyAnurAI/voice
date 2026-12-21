import { createInterface } from "node:readline";
import { engineCalls } from "./calls.ts";
import type { VoiceEngine } from "./engine.ts";

/**
 * The engine as a process of its own: a JSON line in for each call, one out for each
 * answer, so any app (in any language) can hear and speak through it.
 *
 *   in:  {"id":"1","call":"hear","args":{"pcm":"…","turn":true}}
 *   out: {"id":"1","result":{"text":"…"}}
 *
 * Calls: status, set, warm, hear, listen, speak (calls.ts). Ends when its input does.
 */
export function serveStdio(engine: VoiceEngine): void {
  const calls = engineCalls(() => engine);
  type Call = keyof typeof calls;
  const say = (m: object) => {
    process.stdout.write(`${JSON.stringify(m)}\n`);
  };
  createInterface({ input: process.stdin }).on("line", (line) => {
    let m: { id?: unknown; call?: unknown; args?: unknown };
    try {
      m = JSON.parse(line) as typeof m;
    } catch {
      return;
    }
    const id = typeof m.id === "string" ? m.id : null;
    // The engine's own calls only: `in` would also take "constructor" and the like.
    const call =
      typeof m.call === "string" && Object.hasOwn(calls, m.call) ? (m.call as Call) : null;
    if (!id) return;
    if (!call) {
      say({ id, error: "No such call." });
      return;
    }
    const args = (m.args && typeof m.args === "object" ? m.args : {}) as never;
    void (calls[call] as (a: never) => Promise<unknown>)(args).then(
      (result) => {
        say({ id, result });
      },
      (e: unknown) => {
        say({ id, error: e instanceof Error ? e.message : String(e) });
      },
    );
  });
  // The other end closed: nothing more will be asked.
  process.stdin.on("end", () => {
    process.exit(0);
  });
}
