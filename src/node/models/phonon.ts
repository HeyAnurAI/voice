import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { countingInto, fetchTo, has } from "../fetch-to.ts";
import type { SpeakingPart } from "../parts.ts";
import { DEFAULT_PHONON_VOICE, PHONON_VOICES, phononVoice } from "../../phonon-voices.ts";

/** Phonon's runner, as its makers publish it, with each build's SHA-256. */
const PTTS_VERSION = "0.8.2";
/** By system and chip (`process.platform`-`process.arch`): the archive, its SHA-256, and the program in it. */
export const PTTS_BUILDS: Record<string, { file: string; sha256: string; program: string }> = {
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
  "linux-x64": {
    file: `ptts-${PTTS_VERSION}-x86_64-unknown-linux-gnu.tar.gz`,
    sha256: "8d1bcbfbd187abb084eec15dde5709126194a6eb9a04f7e19a783cbfeb52a273",
    program: "ptts",
  },
  "linux-arm64": {
    file: `ptts-${PTTS_VERSION}-aarch64-unknown-linux-gnu.tar.gz`,
    sha256: "32e560fa15229e754c452c52b924dd82b4c0b7ab51c106611e23e25a223761a0",
    program: "ptts",
  },
};
export const PTTS_FROM = `https://github.com/gradium-ai/xn-ptts/releases/download/v${PTTS_VERSION}/`;

/** What decides whether a build runs here; `glibc` and `cpu` matter on Linux only. */
export type Computer = {
  platform: string;
  arch: string;
  /** The C library's version ("2.39"); null where it isn't glibc (Alpine's musl). */
  glibc: string | null;
  /** The processor's features, as /proc/cpuinfo names them; null when they can't be read. */
  cpu: ReadonlySet<string> | null;
};

/** The oldest glibc the Linux builds run on (their makers' docs/cli.md): Ubuntu 22.04's. */
const GLIBC = [2, 35] as const;
/**
 * What x86-64-v3 adds, which the Linux x64 build is compiled for: Intel and AMD since about 2015.
 * LZCNT ("abm") is left out: Docker on a Mac has it but doesn't list it.
 */
const V3 = ["avx", "avx2", "bmi1", "bmi2", "f16c", "fma", "movbe"];

/** Why Phonon can't run on a computer; null when it can. */
export function whyNoPhonon(on: Computer): string | null {
  if (!(`${on.platform}-${on.arch}` in PTTS_BUILDS))
    return `Phonon has no runner for ${on.platform} on ${on.arch}.`;
  if (on.platform !== "linux") return null;
  const needs = `Phonon needs glibc ${GLIBC.join(".")} or newer (Ubuntu 22.04, Debian 12)`;
  if (!on.glibc) return `${needs}; this Linux has another C library.`;
  const [major = 0, minor = 0] = on.glibc.split(".").map(Number);
  if (major < GLIBC[0] || (major === GLIBC[0] && minor < GLIBC[1]))
    return `${needs}; this Linux has ${on.glibc}.`;
  const { cpu } = on;
  if (on.arch === "x64" && cpu && !V3.every((f) => cpu.has(f)))
    return "Phonon needs a processor with AVX2 (x86-64-v3).";
  return null;
}

/** This Linux's glibc, from Node's own report; null where it runs on another C library. */
function glibcHere(): string | null {
  // Not in Node's types yet.
  const report = process.report as typeof process.report & { excludeNetwork?: boolean };
  // The network part looks up every open connection's name, which can take seconds.
  const was = report.excludeNetwork ?? false;
  report.excludeNetwork = true;
  try {
    const { header } = report.getReport() as { header?: { glibcVersionRuntime?: string } };
    return header?.glibcVersionRuntime ?? null;
  } finally {
    report.excludeNetwork = was;
  }
}

function cpuHere(): ReadonlySet<string> | null {
  try {
    const flags = /^flags\s*:(.*)$/m.exec(readFileSync("/proc/cpuinfo", "utf8"))?.[1];
    return flags ? new Set(flags.trim().split(/\s+/)) : null;
  } catch {
    return null;
  }
}

let here: { why: string | null } | null = null;
/** Why Phonon can't run on this computer, looked up once; null when it can. */
export function whyNoPhononHere(): string | null {
  const { platform, arch } = process;
  const linux = platform === "linux";
  here ??= {
    why: whyNoPhonon({
      platform,
      arch,
      glibc: linux ? glibcHere() : null,
      cpu: linux ? cpuHere() : null,
    }),
  };
  return here.why;
}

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
        ["--lang", "en", "--quant", "q8", "--voice", voice, "-o", out, "--", text],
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
    remove: async ({ dir }) => {
      await rm(path.dirname(ptts(dir)), { recursive: true, force: true });
      await rm(path.join(dir, "phonon"), { recursive: true, force: true });
    },
    // The runner (9 MB), the model (65 MB) and a voice or two.
    // Its runner's archive and the model and voice ptts fetches for itself.
    bytes: 75_000_000,
    ready: async ({ dir, fetching, signal: stop }) => {
      // Not a fetch that failed: there is nothing to fetch here, now or on a retry.
      const why = whyNoPhononHere();
      if (why || !build)
        throw Object.assign(new Error(why ?? "Phonon has no runner here."), { permanent: true });
      if (!(await has(ptts(dir)))) {
        fetching();
        // Fetched and opened under names of its own, then moved into place whole: another app
        // fetching it too never sees half a runner, nor loses its archive mid-open.
        const own = `${String(process.pid)}-${Math.random().toString(36).slice(2, 8)}`;
        const archive = path.join(dir, `${build.file}.${own}`);
        await fetchTo(PTTS_FROM + build.file, archive, build.sha256, stop);
        const final = path.dirname(ptts(dir));
        const into = `${final}.${own}.part`;
        await mkdir(into, { recursive: true });
        // The system's own tar opens both: a .tar.gz on a Mac and Linux, a .zip on Windows (bsdtar, since Windows 10).
        const tar =
          process.platform === "win32"
            ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
            : process.platform === "linux"
              ? "tar" // Not in /usr/bin on every Linux (NixOS).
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
        const program = path.join(into, build.program);
        if (process.platform !== "win32") await chmod(program, 0o755);
        await rm(archive, { force: true });
        // Another app may have put it in place meanwhile: theirs stands, this copy goes.
        await rename(into, final).catch(async () => {
          await rm(into, { recursive: true, force: true });
        });
      }
      // Its first words fetch its model and voice: said to no one now, so the first real reply doesn't wait.
      if (!(await has(path.join(dir, "phonon")))) fetching();
      await countingInto(path.join(dir, "phonon"), say(dir, "Ready.", DEFAULT_PHONON_VOICE, stop));
    },
    // A voice not spoken in before isn't here: that run fails at once, and the next fetches it (a second or so).
    speak: async (text, { dir, piece, voice: asked }) => {
      const voice = phononVoice(asked);
      piece(await say(dir, text, voice, undefined, true).catch(() => say(dir, text, voice)));
    },
  };
}
