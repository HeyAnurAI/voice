import { type ChildProcess, execFile, spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import type { HearingPart } from "../parts.ts";

/**
 * macOS's own speech model (SpeechTranscriber, macOS 26+), through `anur-hear`
 * (apple-hear.swift): as quick as Moonshine for the captions, surer on short
 * commands, and nothing of Anur's to download (spike 2026-12-10, 40 recordings).
 * `program` is that file; `ready` fails where it can't hear (an older macOS).
 */
export function appleSpeech(program: string): HearingPart {
  let child: ChildProcess | null = null;
  const waiting = new Map<string, { ok: (s: string) => void; fail: (e: Error) => void }>();
  let next = 0;
  const running = () => {
    if (child && child.exitCode === null && !child.killed) return child;
    const c = spawn(program, ["--serve"], { stdio: ["pipe", "pipe", "ignore"] });
    createInterface({ input: c.stdout }).on("line", (line) => {
      let m: { id?: string; text?: string; error?: string };
      try {
        m = JSON.parse(line) as typeof m;
      } catch {
        return;
      }
      const w = m.id ? waiting.get(m.id) : undefined;
      if (!w || !m.id) return;
      waiting.delete(m.id);
      if (m.error) w.fail(new Error(m.error));
      else w.ok(m.text ?? "");
    });
    c.on("exit", () => {
      for (const w of waiting.values()) w.fail(new Error("apple-hear stopped."));
      waiting.clear();
    });
    // Voice mode outlives no one: Anur quitting takes it with it.
    c.unref();
    child = c;
    return c;
  };
  return {
    name: "apple-speech",
    // macOS fetches its own model, outside the voice folder.
    bytes: 0,
    ready: ({ fetching, signal }) =>
      new Promise<void>((ok, fail) => {
        // The system's English model, fetched once by macOS if it isn't on this Mac yet.
        const c = execFile(
          program,
          ["--ready"],
          { timeout: 15 * 60_000, ...(signal ? { signal } : {}) },
          (e) => {
            if (e) fail(new Error(e.message));
            else ok();
          },
        );
        c.stdout?.once("data", () => {
          fetching();
        });
      }),
    hear: async (pcm, { soFar }) => {
      const id = String(++next);
      const words = await new Promise<string>((ok, fail) => {
        waiting.set(id, { ok, fail });
        const bytes = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        running().stdin?.write(`${JSON.stringify({ id, pcm: bytes.toString("base64") })}\n`);
      });
      soFar?.(words);
      return words;
    },
    warm: () => {
      running();
      return Promise.resolve();
    },
  };
}

/**
 * Apple's hearing where this Mac has it, else `fallback` (Moonshine): checked before
 * anything is fetched, so a Mac that hears with Apple's never downloads Moonshine, and
 * one that had it from before has its copy removed (`fallbackDir`, under the voice folder).
 */
export function preferApple(
  program: string | null,
  fallback: HearingPart,
  fallbackDir: string,
): HearingPart {
  const apple = program && process.platform === "darwin" ? appleSpeech(program) : null;
  let chosen: HearingPart | null = null;
  const part = () => chosen ?? fallback;
  return {
    get name() {
      return part().name;
    },
    get bytes() {
      return part().bytes ?? 0;
    },
    ready: async (context) => {
      const { dir, signal } = context;
      if (apple)
        try {
          await apple.ready(context);
          chosen = apple;
          await rm(path.join(dir, fallbackDir), { recursive: true, force: true });
          return;
        } catch (e) {
          if (signal?.aborted) throw e;
        }
      chosen = fallback;
      await fallback.ready(context);
    },
    hear: (pcm, context) => part().hear(pcm, context),
    warm: async (context) => {
      await part().warm?.(context);
    },
  };
}
