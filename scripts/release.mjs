/**
 * Releases the next version, by semantic versioning: say which kind it is, and this works
 * out the number, tests it all, publishes it to npm, and commits and tags it on main.
 *
 *   pnpm release patch   fixes only
 *   pnpm release minor   something new (before 1.0, also anything that breaks)
 *   pnpm release major   anything that breaks (from 1.0)
 *
 * From a clean main that is origin/main. If publishing fails, the version commit is undone.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
const out = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const fail = (why) => {
  console.error(why);
  process.exit(1);
};

/** The next version: `kind` raised by one, the parts after it back to zero. */
export function next(version, kind) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`${version} isn't a plain major.minor.patch version.`);
  const [major, minor, patch] = m.slice(1).map(Number);
  if (kind === "major") return `${String(major + 1)}.0.0`;
  if (kind === "minor") return `${String(major)}.${String(minor + 1)}.0`;
  if (kind === "patch") return `${String(major)}.${String(minor)}.${String(patch + 1)}`;
  throw new Error("Say which kind of release: patch, minor or major.");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const kind = process.argv[2];
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  let version;
  try {
    version = next(pkg.version, kind);
  } catch (e) {
    fail(e.message);
  }
  if (out("git", ["branch", "--show-current"]) !== "main") fail("Release from main.");
  if (out("git", ["status", "--porcelain"])) fail("Commit or stash what has changed first.");
  run("git", ["fetch", "--quiet", "origin", "main", "--tags"]);
  if (out("git", ["rev-parse", "HEAD"]) !== out("git", ["rev-parse", "origin/main"]))
    fail("main isn't origin/main: pull or push first.");
  if (out("git", ["tag", "--list", `v${version}`])) fail(`v${version} is tagged already.`);
  try {
    execFileSync("npm", ["view", `${pkg.name}@${version}`, "version"], { stdio: "pipe" });
    fail(`${pkg.name}@${version} is on npm already.`);
  } catch {
    // Not published yet: go on.
  }
  console.log(`Releasing ${pkg.name} ${pkg.version} → ${version} (${kind}).`);

  run("pnpm", ["test"]);
  run("pnpm", ["test:browser"]);
  run("pnpm", ["test:e2e"]);

  writeFileSync("package.json", JSON.stringify({ ...pkg, version }, null, 2) + "\n");
  run("git", ["commit", "--quiet", "-am", `Release ${version}`]);
  try {
    // prepublishOnly builds it again, so `npm publish` alone can't send an unbuilt package.
    run("npm", ["publish"]);
  } catch {
    run("git", ["reset", "--quiet", "--hard", "HEAD~1"]);
    fail(`Publishing ${version} failed: the version commit is undone, nothing was pushed.`);
  }
  run("git", ["tag", `v${version}`]);
  run("git", ["push", "--quiet", "origin", "main", `v${version}`]);
  console.log(`Published ${pkg.name}@${version}, and pushed its commit and tag v${version}.`);
}
