import { type ChildProcess, execFile, spawn } from "node:child_process";
import { access, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { HearingPart } from "../parts.ts";

/**
 * macOS's own speech model (SpeechTranscriber, macOS 26+), through `anur-hear`
 * (apple-hear.swift): as quick as Moonshine for the captions, surer on short
 * commands, and nothing of Anur's to download (spike 2026-12-10, 40 recordings).
 * `program` is that file; left out, it is built from the Swift beside this the first time
 * it gets ready, where Xcode's tools are. `ready` fails where it can't hear (an older macOS).
 */
/** How long the helper may take over one stretch of sound. */
const HEAR_TIMEOUT_MS = 20_000;

export function appleSpeech(program?: string): HearingPart {
  let child: ChildProcess | null = null;
  // The program, once known: given, or built into the voice folder.
  let exe = program ?? "";
  const built = (dir: string) => path.join(dir, "apple-hear", "apple-hear");
  const waiting = new Map<string, { ok: (s: string) => void; fail: (e: Error) => void }>();
  let next = 0;
  const running = () => {
    if (child && child.exitCode === null && !child.killed) return child;
    const c = spawn(exe, ["--serve"], { stdio: ["pipe", "pipe", "ignore"] });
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
    const gone = (why: string) => {
      for (const w of waiting.values()) w.fail(new Error(why));
      waiting.clear();
    };
    c.on("exit", () => {
      gone("apple-hear stopped.");
    });
    // A helper that can't start, or dies mid-write, fails the waiting turns: it never takes the app down.
    c.on("error", (e) => {
      gone(`apple-hear couldn't run: ${e.message}`);
    });
    c.stdin.on("error", () => undefined);
    // Voice mode outlives no one: Anur quitting takes it with it.
    c.unref();
    child = c;
    return c;
  };
  return {
    name: "apple-speech",
    // The helper it built, never one it was given; macOS's own model is macOS's to keep.
    remove: async ({ dir }) => {
      if (!program) await rm(path.dirname(built(dir)), { recursive: true, force: true });
    },
    close: () => {
      child?.kill();
      child = null;
      return Promise.resolve();
    },
    label: "Apple speech",
    about: "macOS 26's own, quick and sure",
    licence: "macOS",
    // macOS fetches its own model, outside the voice folder.
    bytes: 0,
    has: async ({ dir }) =>
      process.platform === "darwin" &&
      access(program ?? built(dir)).then(
        () => true,
        () => false,
      ),
    ready: async ({ dir, fetching, signal }) => {
      if (process.platform !== "darwin") throw new Error("Apple speech is macOS's only.");
      exe = program ?? built(dir);
      if (
        !program &&
        !(await access(exe).then(
          () => true,
          () => false,
        ))
      ) {
        fetching();
        await buildAppleHear(exe, signal);
      }
      await new Promise<void>((ok, fail) => {
        // The system's English model, fetched once by macOS if it isn't on this Mac yet.
        const c = execFile(
          exe,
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
      });
    },
    hear: async (pcm, { dir, soFar }) => {
      exe ||= built(dir);
      const id = String(++next);
      const words = await new Promise<string>((ok, fail) => {
        // A helper that stops answering fails the turn, rather than leaving it at work for good.
        const timer = setTimeout(() => {
          waiting.delete(id);
          fail(new Error("apple-hear didn't answer in time."));
        }, HEAR_TIMEOUT_MS);
        const done = (f: () => void) => {
          clearTimeout(timer);
          f();
        };
        waiting.set(id, {
          ok: (s) => {
            done(() => {
              ok(s);
            });
          },
          fail: (e) => {
            done(() => {
              fail(e);
            });
          },
        });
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

/** apple-hear built from its Swift source into `exe`, with Xcode's command line tools. */
async function buildAppleHear(exe: string, signal?: AbortSignal): Promise<void> {
  const source = fileURLToPath(new URL("./apple-hear.swift", import.meta.url));
  await mkdir(path.dirname(exe), { recursive: true });
  const target = `${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-macos13.0`;
  await new Promise<void>((ok, fail) => {
    execFile(
      "xcrun",
      ["swiftc", "-O", "-parse-as-library", "-target", target, "-o", exe, source],
      { timeout: 5 * 60_000, ...(signal ? { signal } : {}) },
      (e) => {
        if (e) fail(new Error(`Building apple-hear needs Xcode's tools: ${e.message}`));
        else ok();
      },
    );
  });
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
    get label() {
      return part().label ?? part().name;
    },
    get about() {
      return part().about ?? "";
    },
    get licence() {
      return part().licence ?? "";
    },
    has: async (context) => (await part().has?.(context)) ?? false,
    remove: async (context) => {
      await apple?.remove?.(context);
      await fallback.remove?.(context);
    },
    close: async () => {
      await apple?.close?.();
      await fallback.close?.();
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
