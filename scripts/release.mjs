/**
 * Publishes this version to npm: from a clean main that is up to date, once its tests
 * pass (browser ones too) and it builds; then tags it vX.Y.Z on GitHub. A release is a
 * commit that raises `version` in package.json, merged, then this.
 *
 *   pnpm release
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
const out = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const fail = (why) => {
  console.error(why);
  process.exit(1);
};

const { name, version } = JSON.parse(readFileSync("package.json", "utf8"));
if (out("git", ["branch", "--show-current"]) !== "main") fail("Release from main.");
if (out("git", ["status", "--porcelain"])) fail("Commit or stash what has changed first.");
run("git", ["fetch", "--quiet", "origin", "main", "--tags"]);
if (out("git", ["rev-parse", "HEAD"]) !== out("git", ["rev-parse", "origin/main"]))
  fail("main isn't origin/main: pull or push first.");
if (out("git", ["tag", "--list", `v${version}`]))
  fail(`v${version} is tagged already: raise the version.`);
try {
  execFileSync("npm", ["view", `${name}@${version}`, "version"], { stdio: "pipe" });
  fail(`${name}@${version} is on npm already: raise the version.`);
} catch {
  // Not published yet: go on.
}

run("pnpm", ["test"]);
run("pnpm", ["test:browser"]);
run("pnpm", ["test:e2e"]);
// prepublishOnly builds it again, so `npm publish` alone can't send an unbuilt package.
run("npm", ["publish"]);
run("git", ["tag", `v${version}`]);
run("git", ["push", "origin", `v${version}`]);
console.log(`Published ${name}@${version} and tagged v${version}.`);
