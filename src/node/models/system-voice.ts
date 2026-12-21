import { execFile, spawn } from "node:child_process";
import { access, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { VoiceInfo } from "../../catalog.ts";
import type { SpeakingPart } from "../parts.ts";

/** The system's own speech on each platform: its program, and how to have it write a WAV. */
type Speaker = {
  label: string;
  about: string;
  /** Whether it can run here; why not, where it can't. */
  check: () => Promise<string | null>;
  voices: () => Promise<VoiceInfo[]>;
  /** The program and arguments that read text on stdin and write `out` as a WAV. */
  run: (
    out: string,
    voice: string | undefined,
  ) => { program: string; args: string[]; env?: NodeJS.ProcessEnv };
};

const output = (program: string, args: string[]) =>
  new Promise<string>((resolve) => {
    execFile(program, args, { windowsHide: true, maxBuffer: 4_000_000 }, (err, out) => {
      resolve(err ? "" : out);
    });
  });

const onPath = async (name: string) => {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter))
    if (
      dir &&
      (await access(path.join(dir, name)).then(
        () => true,
        () => false,
      ))
    )
      return path.join(dir, name);
  return null;
};

const POWERSHELL = path.join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32",
  "WindowsPowerShell",
  "v1.0",
  "powershell.exe",
);

function speaker(): Speaker | null {
  if (process.platform === "darwin")
    return {
      label: "macOS voice",
      about: "Your Mac's own voice; nothing to download",
      check: async () =>
        (await access("/usr/bin/say").then(
          () => true,
          () => false,
        ))
          ? null
          : "macOS's say isn't here.",
      voices: async () =>
        (await output("/usr/bin/say", ["-v", "?"]))
          .split("\n")
          .map((l) => /^(.+?)\s+([a-z]{2,3})_([A-Z]{2,3}|\d{3})\s+#/.exec(l))
          .filter((m): m is RegExpExecArray => !!m && m[2] === "en")
          .map((m) => ({ name: (m[1] ?? "").trim(), language: `${m[2] ?? ""}-${m[3] ?? ""}` })),
      // Text from stdin (-f -), so a line starting "-" is said, not read as an option.
      run: (out, voice) => ({
        program: "/usr/bin/say",
        args: [
          "-f",
          "-",
          "-o",
          out,
          "--file-format=WAVE",
          "--data-format=LEI16@22050",
          ...(voice ? ["-v", voice] : []),
        ],
      }),
    };
  if (process.platform === "win32") {
    const script = [
      // stdin as UTF-8, not the console's code page: quotes and dashes come through.
      "[Console]::InputEncoding = [System.Text.Encoding]::UTF8",
      "Add-Type -AssemblyName System.Speech",
      "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
      "if ($env:VOICE_NAME) { $s.SelectVoice($env:VOICE_NAME) }",
      "$s.SetOutputToWaveFile($env:VOICE_OUT)",
      "$s.Speak([Console]::In.ReadToEnd())",
      "$s.Dispose()",
    ].join("; ");
    return {
      label: "Windows voice",
      about: "Windows' own voice; nothing to download",
      check: async () =>
        (await access(POWERSHELL).then(
          () => true,
          () => false,
        ))
          ? null
          : "PowerShell isn't here.",
      voices: async () =>
        (
          await output(POWERSHELL, [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Culture }",
          ])
        )
          .split(/\r?\n/)
          .map((l) => l.trim().split("|"))
          .filter(([name, culture]) => name && culture?.startsWith("en"))
          .map(([name, culture]) => ({ name: name ?? "", language: culture ?? "" })),
      // Names and text go by environment and stdin, never into the script.
      run: (out, voice) => ({
        program: POWERSHELL,
        args: ["-NoProfile", "-NonInteractive", "-Command", script],
        env: { ...process.env, VOICE_OUT: out, VOICE_NAME: voice ?? "" },
      }),
    };
  }
  return {
    label: "eSpeak NG",
    about: "eSpeak NG, if installed; nothing to download",
    check: async () =>
      (await onPath("espeak-ng")) || (await onPath("espeak"))
        ? null
        : "Speaking with the system's voice needs eSpeak NG: install it (apt install espeak-ng).",
    voices: () => Promise.resolve([]),
    run: (out, voice) => ({
      program: "espeak-ng",
      args: ["--stdin", "-w", out, ...(voice ? ["-v", voice] : [])],
    }),
  };
}

/**
 * The computer's own voice: macOS's `say`, Windows' speech, or eSpeak NG on Linux. Nothing to
 * download, so voice can talk at once; it sounds plainer than Phonon.
 */
export function systemVoice(): SpeakingPart {
  const own = speaker();
  const DEFAULT: VoiceInfo = { name: "Default", about: "The voice set in your system's settings" };
  // "Default" from the start: a picker has something to show before ready() ends.
  let voices: VoiceInfo[] = [DEFAULT];
  let program: string | null = null;
  const part: SpeakingPart = {
    name: "system-voice",
    label: own?.label ?? "System voice",
    about: own?.about ?? "The computer's own voice",
    licence: "The system's",
    bytes: 0,
    get voices() {
      return voices;
    },
    has: () => Promise.resolve(true),
    ready: async () => {
      const why = own ? await own.check() : "No system voice on this platform.";
      if (why) throw Object.assign(new Error(why), { permanent: true });
      voices = [DEFAULT, ...((await own?.voices()) ?? [])];
      // On Linux, eSpeak NG where it is, else the older eSpeak.
      program = process.platform === "linux" && !(await onPath("espeak-ng")) ? "espeak" : null;
      // A word said to no one: a voice that is there but can't speak fails here, not mid-reply.
      await sayTo("Ready.", undefined);
    },
    speak: async (text, { piece, voice }) => {
      piece(await sayTo(text, voice));
    },
  };
  return part;

  /** The text as a WAV, from the system's own voice; given up on after 30 seconds. */
  async function sayTo(text: string, voice: string | undefined): Promise<Uint8Array> {
    if (!own) throw new Error("No system voice on this platform.");
    const out = path.join(
      tmpdir(),
      `voice-say-${String(process.pid)}-${Math.random().toString(36).slice(2, 8)}.wav`,
    );
    const known =
      voice && voice !== "Default" && voices.some((v) => v.name === voice) ? voice : undefined;
    const run = own.run(out, known);
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(program ?? run.program, run.args, {
          windowsHide: true,
          stdio: ["pipe", "ignore", "pipe"],
          ...(run.env ? { env: run.env } : {}),
        });
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error(`${run.program} took over 30 seconds to speak.`));
        }, 30_000);
        let errors = "";
        child.stderr.on("data", (c: Buffer) => (errors += c.toString("utf8")));
        child.on("error", (e) => {
          clearTimeout(timer);
          reject(e);
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error(errors.trim() || `${run.program} stopped (${String(code)}).`));
        });
        child.stdin.on("error", () => undefined);
        child.stdin.end(text);
      });
      return new Uint8Array(await readFile(out));
    } finally {
      await rm(out, { force: true });
    }
  }
}
