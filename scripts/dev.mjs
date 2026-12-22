/**
 * The talk page from source: builds, starts the CLI, and does both again when src changes.
 *
 *   pnpm dev [the CLI's options]
 *
 * A change that doesn't type-check leaves the server that is running as it was. The access key
 * stays the same across restarts, so a page already open only needs a refresh.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { watch } from "node:fs";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
const env = { ...process.env, VOICE_DEV_KEY: randomBytes(18).toString("base64url") };
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
const say = (text) => process.stdout.write(`[dev] ${text}\n`);

let child = null;
let opened = false;
let ending = false;
let busy = false;
let again = false;
let timer;

/** Runs a Node script to its end; false when it failed (it has said why). */
function run(...script) {
  try {
    execFileSync(process.execPath, script, { stdio: "inherit" });
    return true;
  } catch {
    return false;
  }
}

function start() {
  // The page is opened the first time only: later, the open one is refreshed.
  const more = opened ? ["--no-open"] : [];
  opened = true;
  const started = spawn(process.execPath, ["dist/node/cli.js", ...args, ...more], {
    stdio: "inherit",
    env,
  });
  child = started;
  started.on("exit", (code) => {
    if (child !== started) return; // stopped here, for a restart
    child = null;
    if (ending || code === 0) process.exit(code ?? 0);
    say("The server stopped. Waiting for a change in src to start it again.");
  });
}

/** Ends the server and waits until it has, so its port is free. */
async function stop() {
  const old = child;
  child = null;
  if (!old) return;
  const gone = new Promise((resolve) => old.once("exit", resolve));
  old.kill("SIGTERM");
  await gone;
}

async function rebuild() {
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  do {
    again = false;
    say("Changed: rebuilding.");
    // Checked before the build, which empties dist/ under the running server.
    if (!run(tsc, "-p", "tsconfig.build.json", "--noEmit")) {
      say("Not restarted: fix the errors above and save.");
      continue;
    }
    await stop();
    if (ending) process.exit(0);
    if (run("scripts/build.mjs")) start();
    else say("The build failed. Waiting for a change in src.");
  } while (again);
  busy = false;
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => {
    ending = true;
    if (!child) process.exit(0);
    // Ctrl-C in a terminal reaches the server by itself.
    if (signal !== "SIGINT" || !process.stdin.isTTY) child.kill(signal);
  });

if (!run("scripts/build.mjs")) process.exit(1);
start();
watch("src", { recursive: true }, (_event, name) => {
  if (name?.endsWith(".test.ts")) return;
  // An editor saves in several steps, and a branch switch touches many files: one rebuild.
  clearTimeout(timer);
  timer = setTimeout(() => void rebuild(), 200);
});
