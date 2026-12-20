/**
 * The package as npm gets it: JavaScript and types in dist/, with the microphone's
 * worklet and the Apple speech program's source beside them.
 *
 *   node scripts/build.mjs
 */
import { execFileSync } from "node:child_process";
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
execFileSync("node_modules/.bin/tsc", ["-p", "tsconfig.build.json"], { stdio: "inherit" });
mkdirSync("dist/node/models", { recursive: true });
copyFileSync("src/tap.worklet.js", "dist/tap.worklet.js");
copyFileSync("src/talk/index.html", "dist/talk/index.html");
copyFileSync("brand/logo.svg", "dist/logo.svg");
chmodSync("dist/node/cli.js", 0o755);
copyFileSync("src/node/models/apple-hear.swift", "dist/node/models/apple-hear.swift");

// Types point at the JavaScript beside them: tsc keeps the sources' ".ts" in declarations.
for (const name of readdirSync("dist", { recursive: true })) {
  const file = path.join("dist", String(name));
  if (!file.endsWith(".d.ts")) continue;
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(/(from\s+"\.{1,2}\/[^"]+)\.ts"/g, '$1.js"'));
}
