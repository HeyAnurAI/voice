import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { countingInto, fetchTo, has } from "../fetch-to.ts";
import type { PartContext, SpeakingPart } from "../parts.ts";
import { DEFAULT_PHONON_VOICE, PHONON_VOICES } from "../../phonon-voices.ts";
import { KeptPhonon } from "./phonon-kept.ts";
import { checkVoiceFile } from "./voice-file.ts";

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

/**
 * The same version for WebAssembly, as its makers publish it on npm: kept loaded, it starts a
 * sentence sooner (phonon-kept.ts). Kept at the runner's version, so both are one voice.
 */
export const KEPT = {
  url: `https://registry.npmjs.org/phonon-tts/-/phonon-tts-${PTTS_VERSION}.tgz`,
  sha256: "3efd83df9f394a17bf9864521c9a1d9be9edae7983f2c0c8be666163d97fcd9a",
};
/** Of its archive, only what runs in Node: the rest is for pages. */
const KEPT_FILES = [
  "package.json",
  "wasm/phonon_tts.js",
  "wasm/phonon_tts_bg.wasm",
  "LICENSE-MIT",
  "LICENSE-APACHE",
  "THIRD_PARTY_LICENSES.md",
];

/** Where the runner keeps the model and the voices it fetched: the revisions it is pinned to. */
const HUB = path.join("phonon", "hub");
const MODEL = path.join(
  HUB,
  "models--gradium--phonon-31m-en",
  "snapshots",
  "92741c5b07d085ff840e26fea8ce43110b87852f",
);
const VOICES = path.join(
  HUB,
  "models--gradium--phonon-voices",
  "snapshots",
  "da6c9ec0d47be8df5c87c730a3aa97187f3229c3",
);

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

/** A voice of the app's own: a Phonon voice file, as Gradium makes from a recording. */
export type PhononVoiceFile = {
  /** What it is asked for by (`voice`), and what a picker calls it. */
  name: string;
  /** Where it is (`.safetensors`). Only a voice you may use. */
  file: string;
};

export type PhononOptions = {
  /** Voices of the app's own to speak in, ahead of Phonon's 25; the first is its first choice. */
  voices?: readonly PhononVoiceFile[];
};

/** Each of the app's own voices by its name, which no other voice may have. */
function ownVoices(given: readonly PhononVoiceFile[]): Map<string, string> {
  const own = new Map<string, string>();
  for (const { name, file } of given) {
    if (!name.trim()) throw new Error(`The voice at ${file} needs a name.`);
    if (!file) throw new Error(`The voice "${name}" has no file.`);
    if (own.has(name)) throw new Error(`Two voices are named "${name}": each needs its own name.`);
    if (PHONON_VOICES.some((v) => v.name === name))
      throw new Error(`"${name}" is one of Phonon's own voices: give yours another name.`);
    own.set(name, path.resolve(file));
  }
  return own;
}

/** The system's own tar opens every archive: .tar.gz on a Mac and Linux, .zip on Windows (bsdtar, since Windows 10). */
const TAR =
  process.platform === "win32"
    ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : process.platform === "linux"
      ? "tar" // Not in /usr/bin on every Linux (NixOS).
      : "/usr/bin/tar";

/**
 * An archive its makers publish, opened into the folder `final` (without its own top folder), or
 * only `members` of it. Fetched and opened under names of its own, then moved into place whole:
 * another app fetching it too never sees half of it, nor loses its archive mid-open.
 */
async function fetchInto(
  final: string,
  from: { url: string; sha256: string; members?: readonly string[]; program?: string },
  stop?: AbortSignal,
): Promise<void> {
  const own = `${String(process.pid)}-${Math.random().toString(36).slice(2, 8)}`;
  const archive = `${final}.${own}.archive`;
  const into = `${final}.${own}.part`;
  try {
    await fetchTo(from.url, archive, from.sha256, stop);
    await mkdir(into, { recursive: true });
    await new Promise<void>((resolve, reject) => {
      execFile(
        TAR,
        ["-xf", archive, "-C", into, "--strip-components", "1", ...(from.members ?? [])],
        { windowsHide: true },
        (err) => {
          if (err) reject(new Error(err.message));
          else resolve();
        },
      );
    });
    if (from.program && process.platform !== "win32")
      await chmod(path.join(into, from.program), 0o755);
    // Another app may have put it in place meanwhile: theirs stands, this copy goes.
    await rename(into, final).catch(() => undefined);
  } finally {
    await rm(archive, { force: true });
    await rm(into, { recursive: true, force: true });
  }
}

/**
 * Phonon 31M (65 MB) through its makers' runner, `ptts` (9 MB), both Apache
 * 2.0. The runner writes a whole WAV, so a text is one piece; the page asks
 * for a sentence at a time, which is what makes a reply start at once.
 * It makes speech about 25 times faster than it is said; what took the time was
 * asking Hugging Face, on every run, whether the model and voice were current
 * (0.5 s to seconds, by the network). Pinned to one revision, they never change,
 * so a run reads only what is here, and asks the Hub only when something isn't.
 *
 * Asked for its sound as it is made (`stream`), it is kept loaded instead (phonon-kept.ts),
 * and the runner says what that can't.
 */
export function phonon(options: PhononOptions = {}): SpeakingPart {
  const own = ownVoices(options.voices ?? []);
  const [firstOwn] = own.keys();
  /** Why a voice of the app's own can't speak, by its name, as last looked at. */
  const wrong = new Map<string, string>();
  /** The voice to speak in, by name: the first choice for one it doesn't have. */
  const nameFor = (asked: string | undefined): string =>
    asked !== undefined && (own.has(asked) || PHONON_VOICES.some((v) => v.name === asked))
      ? asked
      : (firstOwn ?? DEFAULT_PHONON_VOICE);
  /** A voice as the runner takes it: a name it knows, or a file of the app's own, looked at first. */
  const runnerVoice = async (name: string): Promise<string> => {
    const file = own.get(name);
    if (!file) return name;
    try {
      const { madeFor } = await checkVoiceFile(file);
      wrong.delete(name);
      if (madeFor && !warned.has(file)) {
        warned.add(file);
        console.warn(
          `Voice: ${file} was made for another version of Phonon (${madeFor}), so it may sound less like the person.`,
        );
      }
      return file;
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      wrong.set(name, why);
      throw new Error(`The voice "${name}" can't speak. ${why}`, { cause: e });
    }
  };
  const warned = new Set<string>();
  const build = PTTS_BUILDS[`${process.platform}-${process.arch}`];
  const ptts = (dir: string) => path.join(dir, `ptts-${PTTS_VERSION}`, build?.program ?? "ptts");
  const say = (
    dir: string,
    text: string,
    voice: string,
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
  const keptAt = (dir: string) => path.join(dir, `ptts-wasm-${PTTS_VERSION}`);
  let fetchingKept: Promise<void> | null = null;
  /** The kept voice's files (7 MB), fetched once; speaking never waits on them. */
  const fetchKept = (dir: string, stop?: AbortSignal): Promise<void> =>
    (fetchingKept ??= (async () => {
      if (await has(keptAt(dir))) return;
      const members = KEPT_FILES.map((f) => `package/${f}`);
      await fetchInto(keptAt(dir), { ...KEPT, members }, stop);
    })().finally(() => {
      fetchingKept = null;
    }));
  let catalog: Map<string, string> | null = null;
  /** The file of a voice (`runnerVoice`); null for one the runner hasn't fetched yet. */
  const voiceAt = async (dir: string, voice: string): Promise<string | null> => {
    if (path.isAbsolute(voice)) return voice;
    if (!catalog) {
      const lines = await readFile(path.join(dir, VOICES, "voices.jsonl"), "utf8").catch(() => "");
      if (!lines) return null;
      catalog = new Map(
        lines
          .split("\n")
          .filter((l) => l.trim())
          .map((l) => JSON.parse(l) as { name: string; filename: string })
          .map((v) => [v.name, v.filename]),
      );
    }
    const name = catalog.get(voice);
    const at = name && path.join(dir, VOICES, name);
    return at && (await has(at)) ? at : null;
  };
  let kept: Promise<KeptPhonon | null> | null = null;
  /** Moved on by `close`, so one still loading then lets go of itself. */
  let run = 0;
  /** What is loaded now, without waiting for it. */
  let loaded: KeptPhonon | null = null;
  /** What it will most likely speak in: its first choice, or where that can't, one that can. */
  const likely = async (): Promise<string> => {
    for (const name of own.keys()) {
      const file = await runnerVoice(name).catch(() => null);
      if (file) return file;
    }
    return DEFAULT_PHONON_VOICE;
  };
  const keep = ({ dir }: PartContext): Promise<KeptPhonon | null> => {
    if (kept) return kept;
    const mine = run;
    kept = (async () => {
      await fetchKept(dir);
      const model = (name: string) => path.join(dir, MODEL, name);
      const phonon = await KeptPhonon.load({
        js: path.join(keptAt(dir), "wasm", "phonon_tts.js"),
        wasm: path.join(keptAt(dir), "wasm", "phonon_tts_bg.wasm"),
        weights: model("model.q8.gguf"),
        tokenizer: model("tokenizer.json"),
        config: model("config.json"),
        // So its first sentence doesn't wait on that.
        voice: (await voiceAt(dir, await likely())) ?? model("default-voice.safetensors"),
      });
      // Closed while it loaded.
      if (mine !== run) {
        await phonon?.close();
        return null;
      }
      return (loaded = phonon);
    })().catch(() => {
      // Its files couldn't be fetched (no network): tried again the next time.
      if (mine === run) kept = null;
      return null;
    });
    return kept;
  };
  return {
    name: "phonon-31m-en",
    label: "Phonon 31M",
    about: own.size
      ? `English, ${String(own.size)} of your own and 25 more voices`
      : "English, 25 voices",
    licence: "Apache-2.0",
    get voices() {
      return [
        ...[...own.keys()].map((name) => {
          const error = wrong.get(name);
          return { name, about: "Your own voice", language: "en", ...(error ? { error } : {}) };
        }),
        ...[
          ...PHONON_VOICES.filter((v) => v.name === DEFAULT_PHONON_VOICE),
          ...PHONON_VOICES.filter((v) => v.name !== DEFAULT_PHONON_VOICE),
        ].map((v) => ({
          name: v.name,
          about: `${v.accent}, ${v.sounds.toLowerCase()}`,
          language: "en",
        })),
      ];
    },
    has: async ({ dir }) => (await has(ptts(dir))) && has(path.join(dir, "phonon")),
    remove: async ({ dir }) => {
      await rm(path.dirname(ptts(dir)), { recursive: true, force: true });
      await rm(path.join(dir, "phonon"), { recursive: true, force: true });
      await rm(keptAt(dir), { recursive: true, force: true });
    },
    // The runner (9 MB), the model (65 MB), a voice or two, and what keeps it loaded (7 MB).
    // Its runner's archive and the model and voice ptts fetches for itself.
    bytes: 82_000_000,
    ready: async ({ dir, fetching, signal: stop }) => {
      // Not a fetch that failed: there is nothing to fetch here, now or on a retry.
      const why = whyNoPhononHere();
      if (why || !build)
        throw Object.assign(new Error(why ?? "Phonon has no runner here."), { permanent: true });
      // Each of the app's own is looked at now, so what is wrong with one is said before it is
      // asked for. The others speak all the same.
      for (const name of own.keys())
        await runnerVoice(name).catch((e: unknown) => {
          console.warn("Voice:", (e as Error).message);
        });
      if (!(await has(ptts(dir)))) {
        fetching();
        await fetchInto(
          path.dirname(ptts(dir)),
          { url: PTTS_FROM + build.file, sha256: build.sha256, program: build.program },
          stop,
        );
      }
      // Its first words fetch its model and voice: said to no one now, so the first real reply doesn't wait.
      if (!(await has(path.join(dir, "phonon")))) fetching();
      await countingInto(path.join(dir, "phonon"), say(dir, "Ready.", await likely(), stop));
      // Behind: until it is here, or where it can't be fetched, the runner says everything.
      void fetchKept(dir, stop).catch(() => undefined);
    },
    warm: async (at) => {
      await keep(at);
    },
    close: async () => {
      const was = kept;
      run += 1;
      kept = loaded = null;
      await (await was)?.close();
    },
    // A voice not spoken in before isn't here: that run fails at once, and the next fetches it (a second or so).
    speak: async (text, { dir, piece, voice: asked, stream }) => {
      // One of the app's own that can't be read fails here: another voice never speaks for it.
      const voice = await runnerVoice(nameFor(asked));
      if (stream) {
        const at = await voiceAt(dir, voice);
        // Busy with another sentence, or not loaded yet: the runner says this one.
        if (at && (await loaded?.speak(text, at, piece))) return;
        void keep({ dir });
      }
      piece(await say(dir, text, voice, undefined, true).catch(() => say(dir, text, voice)));
    },
  };
}
