#!/usr/bin/env node
/**
 * voice: talk to an agent from a browser, every model on this computer.
 *
 *   npx @heyanurai/voice [--agent "<command>"] [--port 4400] [--host 127.0.0.1] [--dir <models>]
 *                        [--setup recommended|smaller|lightest]
 *   npx @heyanurai/voice wavs <lines.txt> [--out <folder>] [--elevenlabs <voice id>]
 */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { installedAgents } from "./agents.ts";
import { commandAgent } from "./command.ts";
import { defaultVoiceDir } from "./engine.ts";
import { phonon } from "./models/phonon.ts";
import { showDownloads } from "./progress.ts";
import { openBrowser, styler } from "./terminal.ts";
import { laterVersion } from "./update-check.ts";
import { inICloud } from "./icloud.ts";
import { askSetup, hasModels, savedSetup, saveSetup } from "./setup-prompt.ts";
import { mb } from "../downloads.ts";
import { SETUPS, setupBytes, type Setup } from "./setups.ts";
import { defaultEngine, serve } from "./server.ts";
import { makeWavs } from "./wavs.ts";

const HELP = `Talk to an agent from your browser, every model on this computer.

  voice [serve] [options]
  voice wavs <lines.txt> [options]

Serving:

  --agent "<command>"  Another agent: a command run for each line, the line on its stdin,
                       its stdout said as it comes. Claude Code, Codex and Gemini are
                       offered by themselves when they are installed.
  --port <port>        4400 by default, or the next free one.
  --host <host>        127.0.0.1 by default: this computer only.
  --dir <folder>       Where the models are kept (${defaultVoiceDir()}).
  --setup <setup>      Which models: recommended (all, about ${mb(setupBytes("recommended"))}), smaller (no Parakeet)
                       or lightest (no Parakeet, the computer's own voice). Asked the first
                       time in a terminal; recommended where it can't ask.
  --no-open            Don't open the page in the browser (it is, in a terminal).
  -h, --help

wavs: one WAV for each line of a file, for tests (@heyanurai/voice/testing). A "…" in a
line is a pause, the voice carrying on after it. Lines starting with # are skipped.

  --out <folder>       Where the WAVs go: ./wavs by default.
  --elevenlabs <id>    Said by this ElevenLabs voice, with ELEVENLABS_API_KEY; by Phonon,
                       on this computer, by default.
  --voice <name>       Which of Phonon's voices.
  --pause-ms <ms>      How long a pause is: 1500 by default.
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    agent: { type: "string" },
    port: { type: "string" },
    host: { type: "string" },
    dir: { type: "string" },
    out: { type: "string" },
    elevenlabs: { type: "string" },
    voice: { type: "string" },
    "pause-ms": { type: "string" },
    setup: { type: "string" },
    "no-open": { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
});
const command = positionals[0] ?? "serve";
if (
  values.help ||
  !["serve", "wavs"].includes(command) ||
  (command === "wavs" && !positionals[1])
) {
  process.stdout.write(HELP);
  process.exit(values.help ? 0 : 1);
}
try {
  createRequire(import.meta.url).resolve("onnxruntime-node");
} catch {
  process.stderr.write(
    "The models need onnxruntime-node beside this package:\n  npm install @heyanurai/voice onnxruntime-node --ignore-scripts\n",
  );
  process.exit(1);
}

if (command === "wavs") {
  const lines = (await readFile(positionals[1] ?? "", "utf8"))
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  if (!values.elevenlabs)
    process.stdout.write("Saying them with Phonon (fetched the first time).\n");
  try {
    const files = await makeWavs({
      lines,
      out: values.out ?? "wavs",
      by: values.elevenlabs
        ? { elevenLabs: { voice: values.elevenlabs } }
        : {
            part: phonon(),
            ...(values.voice ? { voice: values.voice } : {}),
            ...(values.dir ? { dir: values.dir } : {}),
          },
      ...(values["pause-ms"] ? { pauseMs: Number(values["pause-ms"]) } : {}),
    });
    for (const f of files) process.stdout.write(`${f}\n`);
    process.exit(0);
  } catch (e) {
    process.stderr.write(`Couldn't make them: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  }
}

const dir = values.dir ?? defaultVoiceDir();
if (values.setup && !SETUPS.some((s) => s.setup === values.setup)) {
  process.stderr.write(`--setup is one of: ${SETUPS.map((s) => s.setup).join(", ")}.\n`);
  process.exit(1);
}
// iCloud can hold back the agents' files here (Claude Code's conversation among them): said, not stopped.
if (await inICloud(process.cwd()))
  process.stderr.write(
    `${styler(process.stderr).yellow("This folder syncs with iCloud Drive, which can keep agents from reading or saving their files.")}\n` +
      "If replies don't come, start voice in a folder outside iCloud.\n\n",
  );
// Asked once, on a first run in a terminal; given with --setup; else as it was. Someone whose
// models are here already keeps them without being asked.
const given = values.setup as Setup | undefined;
const before = await savedSetup(dir);
const ask =
  !given && !before && !(await hasModels(dir)) && process.stdin.isTTY && process.stdout.isTTY;
const setup: Setup = given ?? before ?? (ask ? await askSetup(dir) : "recommended");
const engine = defaultEngine({ dir, setup });
if (setup !== before) await saveSetup(dir, setup).catch(() => undefined);
// Only a setup picked now (asked, or --setup) goes over what was picked on the page before.
if (given || ask) {
  const models = await engine.models();
  for (const role of ["hear", "hearTurn", "speak", "detect", "endTurn"] as const)
    await engine.choose(role, models[role].chosen);
}
// What was given with --agent first, then what is on this computer: the page picks among them.
const agents = [
  ...(values.agent
    ? [{ id: "command", label: values.agent, agent: commandAgent(values.agent) }]
    : []),
  ...(await installedAgents()),
];
// 4400 unless given; when another run has it, the next free one up to 4409.
const ports = values.port ? [Number(values.port)] : Array.from({ length: 10 }, (_, i) => 4400 + i);
async function listen(): Promise<Awaited<ReturnType<typeof serve>>> {
  for (const port of ports) {
    const host = values.host ? { host: values.host } : {};
    const started = await serve({ engine, agents, port, ...host }).catch((e: unknown) => e);
    if (!(started instanceof Error)) return started as Awaited<ReturnType<typeof serve>>;
    const busy = (started as NodeJS.ErrnoException).code === "EADDRINUSE";
    if (busy && port !== ports.at(-1)) continue;
    process.stderr.write(
      busy
        ? `Couldn't start: port ${String(port)} is in use. Pick another with --port <port>.\n`
        : `Couldn't start: ${started.message}\n`,
    );
    process.exit(1);
  }
  process.exit(1);
}
const server = await listen();
// The address first and plain to see, clickable where the terminal can, and opened for them.
const look = styler();
const pkg = createRequire(import.meta.url)("../../package.json") as {
  name: string;
  version: string;
};
const later = process.stdout.isTTY ? await laterVersion(pkg.name, pkg.version, dir) : null;
if (later)
  process.stdout.write(
    `${look.yellow(`A newer ${pkg.name} is out: ${later} (you have ${pkg.version}).`)}\n` +
      `Update with: ${look.bold(`npm install ${pkg.name}@latest`)}\n`,
  );
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-conversion -- piped, stdout has no isTTY
const opening = !!process.stdout.isTTY && !values["no-open"] && !process.env.CI;
process.stdout.write(
  `\n  ${look.bold("Talk at")}  ${look.link(server.url)}${opening ? look.dim("  (opening in your browser)") : ""}\n` +
    `  ${look.dim(`Agents: ${agents.map((a) => a.label).join(", ")}. Pick one on the page.`)}\n` +
    (server.log ? `  ${look.dim(`Log: ${server.log}`)}\n` : "") +
    "\n",
);
if (opening) openBrowser(server.url);

// The models' download, model by model, until they are all here.
if (process.stdout.isTTY) {
  // The block says what failed; the engine's own warning, with its stack, would break it.
  const warn = console.warn.bind(console);
  console.warn = (...args: unknown[]) => {
    if (typeof args[0] === "string" && args[0].startsWith("Voice couldn't get")) return;
    warn(...args);
  };
}
const stopShowing = showDownloads(engine);

// However it is ended (Ctrl-C, its terminal closed, a kill), answers under way and the models'
// helpers end with it.
for (const ending of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(ending, () => {
    stopShowing();
    // The engine too: downloads under way stop, and their half-fetched files go.
    const closed = server.close().then(() => engine.close());
    const cap = new Promise((resolve) => setTimeout(resolve, 3000).unref());
    void Promise.race([closed, cap]).finally(() => process.exit(0));
  });
