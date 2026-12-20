#!/usr/bin/env node
/**
 * voice: talk to an agent from a browser, every model on this computer.
 *
 *   npx @heyanurai/voice [--agent "<command>"] [--port 4400] [--host 127.0.0.1] [--dir <models>]
 */
import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { commandAgent } from "./command.ts";
import { defaultVoiceDir } from "./engine.ts";
import { defaultEngine, serve } from "./server.ts";

const HELP = `Talk to an agent from your browser, every model on this computer.

  voice [serve] [options]

  --agent "<command>"  What answers: a command run for each line, the line on its stdin,
                       its stdout said as it comes ("claude -p"). Says back what it heard
                       when left out.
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
const server = await serve({
  engine,
  ...(values.agent ? { agent: commandAgent(values.agent) } : {}),
  ...(values.port ? { port: Number(values.port) } : {}),
  ...(values.host ? { host: values.host } : {}),
}).catch((e: unknown) => {
  process.stderr.write(`Couldn't start: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
});
process.stdout.write(`Talk at ${server.url}\n`);
if (!values.agent)
  process.stdout.write('It says back what it hears; give it --agent "<command>" to answer.\n');

// The models' download, in tens, until they are all here.
let said = -1;
const watch = setInterval(() => {
  void engine.look().then((now) => {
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

process.on("SIGINT", () => {
  clearInterval(watch);
  void server.close().then(() => process.exit(0));
});
