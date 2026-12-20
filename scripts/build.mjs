/**
 * The package as npm gets it: JavaScript and types in dist/, with the microphone's
 * worklet and the Apple speech program's source beside them.
 *
 *   node scripts/build.mjs
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

rmSync("dist", { recursive: true, force: true });
// TypeScript's own script, run by this Node: the same on Windows, where .bin holds tsc.cmd.
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
execFileSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], { stdio: "inherit" });
mkdirSync("dist/node/models", { recursive: true });
copyFileSync("src/tap.worklet.js", "dist/tap.worklet.js");
copyFileSync("src/talk/index.html", "dist/talk/index.html");
copyFileSync("brand/logo.svg", "dist/logo.svg");
// The logo's address carries its own hash: a browser keeps a tab's icon by address, so a
// new logo (or one it once failed to load) is fetched again.
const logoHash = createHash("sha256")
  .update(readFileSync("brand/logo.svg"))
  .digest("hex")
  .slice(0, 8);
const page = "dist/talk/index.html";
writeFileSync(
  page,
  readFileSync(page, "utf8").replaceAll("/lib/logo.svg", `/lib/logo.svg?v=${logoHash}`),
);
chmodSync("dist/node/cli.js", 0o755);
copyFileSync("src/node/models/apple-hear.swift", "dist/node/models/apple-hear.swift");

// Types point at the JavaScript beside them: tsc keeps the sources' ".ts" in declarations.
for (const name of readdirSync("dist", { recursive: true })) {
  const file = path.join("dist", String(name));
  if (!file.endsWith(".d.ts")) continue;
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(/(from\s+"\.{1,2}\/[^"]+)\.ts"/g, '$1.js"'));
}
