import { execFile } from "node:child_process";
import { chmod, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fetchTo, has } from "../fetch-to.ts";
import type { SpeakingPart } from "../parts.ts";
import { DEFAULT_PHONON_VOICE, PHONON_VOICES, phononVoice } from "../../phonon-voices.ts";

/** Phonon's runner, as its makers publish it, with each build's SHA-256. */
const PTTS_VERSION = "0.8.2";
/** By system and chip (`process.platform`-`process.arch`): the archive, its SHA-256, and the program in it. */
const PTTS_BUILDS: Record<string, { file: string; sha256: string; program: string }> = {
  "darwin-arm64": {
    file: `ptts-${PTTS_VERSION}-aarch64-apple-darwin.tar.gz`,
    sha256: "eb6646628442881811203ce12cdbd5069aa8ea52fb9806f1adea89e58befc42b",
    program: "ptts",
  },
  "darwin-x64": {
    file: `ptts-${PTTS_VERSION}-x86_64-apple-darwin.tar.gz`,
    sha256: "d5cc48c8c5dcf916b654db118513bae5f865bef0f77a9a94f625d99f8206dcc7",
    program: "ptts",
  },
  "win32-x64": {
    file: `ptts-${PTTS_VERSION}-x86_64-pc-windows-msvc.zip`,
    sha256: "19742bd1aa57962051be5f68b86210d7f28c0759566d0596dcb6ed358f5ef9a3",
    program: "ptts.exe",
  },
};
const PTTS_FROM = `https://github.com/gradium-ai/xn-ptts/releases/download/v${PTTS_VERSION}/`;

/**
 * Phonon 31M (65 MB) through its makers' runner, `ptts` (9 MB), both Apache
 * 2.0. The runner writes a whole WAV, so a text is one piece; the page asks
 * for a sentence at a time, which is what makes a reply start at once.
 * It makes speech about 25 times faster than it is said; what took the time was
 * asking Hugging Face, on every run, whether the model and voice were current
 * (0.5 s to seconds, by the network). Pinned to one revision, they never change,
 * so a run reads only what is here, and asks the Hub only when something isn't.
 */
export function phonon(): SpeakingPart {
  const build = PTTS_BUILDS[`${process.platform}-${process.arch}`];
  const ptts = (dir: string) => path.join(dir, `ptts-${PTTS_VERSION}`, build?.program ?? "ptts");
  const say = (
    dir: string,
    text: string,
    voice = DEFAULT_PHONON_VOICE,
    stop?: AbortSignal,
    offline = false,
  ): Promise<Buffer> => {
    const out = path.join(
      dir,
      `said-${String(Date.now())}-${String(Math.random()).slice(2, 8)}.wav`,
    );
    return new Promise((resolve, reject) => {
      execFile(
        ptts(dir),
        ["--lang", "en", "--quant", "q8", "--voice", voice, text, "-o", out],
        // Phonon keeps its model where this says, inside the app's own folder.
        {
          env: {
            ...process.env,
            HF_HOME: path.join(dir, "phonon"),
            ...(offline ? { HF_HUB_OFFLINE: "1" } : {}),
          },
          timeout: 60_000,
          ...(stop ? { signal: stop } : {}),
          // On Windows, no console window flashes up each time it speaks.
          windowsHide: true,
        },
        (err) => {
          if (err) {
            reject(new Error(err.message));
            return;
          }
          void readFile(out)
            .then(resolve, reject)
            .finally(() => void rm(out, { force: true }));
        },
      );
    });
  };
  return {
    name: "phonon-31m-en",
    label: "Phonon 31M",
    about: "English, 25 voices",
    licence: "Apache-2.0",
    voices: [
      ...PHONON_VOICES.filter((v) => v.name === DEFAULT_PHONON_VOICE),
      ...PHONON_VOICES.filter((v) => v.name !== DEFAULT_PHONON_VOICE),
    ].map((v) => ({
      name: v.name,
      about: `${v.accent}, ${v.sounds.toLowerCase()}`,
      language: "en",
    })),
    has: async ({ dir }) => (await has(ptts(dir))) && has(path.join(dir, "phonon")),
    // The runner (9 MB), the model (65 MB) and a voice or two.
    bytes: 90_000_000,
    ready: async ({ dir, fetching, signal: stop }) => {
      if (!build) throw new Error(`No Phonon runner for ${process.platform} on ${process.arch}.`);
      if (!(await has(ptts(dir)))) {
        fetching();
        const archive = path.join(dir, build.file);
        await fetchTo(PTTS_FROM + build.file, archive, build.sha256, stop);
        const into = path.dirname(ptts(dir));
        await mkdir(into, { recursive: true });
        // The system's own tar opens both: a .tar.gz on a Mac, a .zip on Windows (bsdtar, since Windows 10).
        const tar =
          process.platform === "win32"
            ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
            : "/usr/bin/tar";
        await new Promise<void>((resolve, reject) => {
          execFile(
            tar,
            ["-xf", archive, "-C", into, "--strip-components", "1"],
            { windowsHide: true },
            (err) => {
              if (err) reject(new Error(err.message));
              else resolve();
            },
          );
        });
        if (process.platform !== "win32") await chmod(ptts(dir), 0o755);
        await rm(archive, { force: true });
      }
      // Its first words fetch its model and voice: said to no one now, so the first real reply doesn't wait.
      if (!(await has(path.join(dir, "phonon")))) fetching();
      await say(dir, "Ready.", DEFAULT_PHONON_VOICE, stop);
    },
    // A voice not spoken in before isn't here: that run fails at once, and the next fetches it (a second or so).
    speak: async (text, { dir, piece, voice: asked }) => {
      const voice = phononVoice(asked);
      piece(await say(dir, text, voice, undefined, true).catch(() => say(dir, text, voice)));
    },
  };
}
