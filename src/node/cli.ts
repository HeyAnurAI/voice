#!/usr/bin/env node
/**
 * voice: talk to an agent from a browser, every model on this computer.
 *
 *   npx @heyanurai/voice [--agent "<command>"] [--port 4400] [--host 127.0.0.1] [--dir <models>]
 */
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { installedAgents } from "./agents.ts";
import { commandAgent } from "./command.ts";
import { defaultVoiceDir } from "./engine.ts";
import { defaultEngine, serve } from "./server.ts";

const HELP = `Talk to an agent from your browser, every model on this computer.

  voice [serve] [options]

  --agent "<command>"  Another agent: a command run for each line, the line on its stdin,
                       its stdout said as it comes. Claude Code, Codex and Gemini are
                       offered by themselves when they are installed.
  --port <port>        4400 by default.
  --host <host>        127.0.0.1 by default: this computer only.
  --dir <folder>       Where the models are kept (${defaultVoiceDir()}).
  -h, --help
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    agent: { type: "string" },
    port: { type: "string" },
    host: { type: "string" },
    dir: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});
if (values.help || (positionals[0] && positionals[0] !== "serve")) {
  process.stdout.write(HELP);
  process.exit(values.help ? 0 : 1);
}
try {
  createRequire(import.meta.url).resolve("onnxruntime-node");
} catch {
  process.stderr.write(
    "The models need onnxruntime-node beside this package:\n  npm install @heyanurai/voice onnxruntime-node\n",
  );
  process.exit(1);
}

const engine = defaultEngine(values.dir ? { dir: values.dir } : {});
// What was given with --agent first, then what is on this computer: the page picks among them.
const agents = [
  ...(values.agent
    ? [{ id: "command", label: values.agent, agent: commandAgent(values.agent) }]
    : []),
  ...(await installedAgents()),
];
const server = await serve({
  engine,
  agents,
  ...(values.port ? { port: Number(values.port) } : {}),
  ...(values.host ? { host: values.host } : {}),
}).catch((e: unknown) => {
  process.stderr.write(`Couldn't start: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
process.stdout.write(`Talk at ${server.url}\n`);
process.stdout.write(`Agents: ${agents.map((a) => a.label).join(", ")}. Pick one on the page.\n`);

// The models' download, in tens, until they are all here.
let said = -1;
const watch = setInterval(() => {
  void engine.status().then((now) => {
    if (now.progress === null) {
      if (said !== -1) process.stdout.write("The voice models are here.\n");
      clearInterval(watch);
      return;
    }
    const tens = Math.floor(now.progress * 10) * 10;
    if (tens !== said) process.stdout.write(`Getting the voice models: ${String(tens)}%\n`);
    said = tens;
  });
}, 2000);

// However it is ended (Ctrl-C, its terminal closed, a kill), answers under way and the models'
// helpers end with it.
for (const ending of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.on(ending, () => {
    clearInterval(watch);
    void server.close().then(() => process.exit(0));
  });
