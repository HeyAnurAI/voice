/**
 * Releases the next version, by semantic versioning: say which kind it is, and this works
 * out the number, tests it all, turns the changelog's Unreleased section into that version's,
 * and commits, tags and pushes it. The tag's workflow (.github/workflows/release.yml) then
 * publishes it to npm with provenance and makes its GitHub Release.
 *
 *   pnpm release patch   fixes only
 *   pnpm release minor   something new (before 1.0, also anything that breaks)
 *   pnpm release major   anything that breaks (from 1.0)
 *
 * From a clean main that is origin/main. `node scripts/release.mjs notes 1.2.3` prints a
 * version's changelog section.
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

const UNRELEASED = /^## Unreleased\n([\s\S]*?)(?=^## |(?![\s\S]))/m;

/**
 * The changelog with its Unreleased section given to `version`, and a fresh empty one above it.
 * @param {string} changelog @param {string} version @param {string} date
 */
export function promote(changelog, version, date) {
  const m = UNRELEASED.exec(changelog);
  if (!m?.[1]?.trim())
    throw new Error("The changelog's Unreleased section is empty: say what changed.");
  return changelog.replace(UNRELEASED, `## Unreleased\n\n## ${version} (${date})\n${m[1]}`);
}

/**
 * A version's section of the changelog, without its heading.
 * @param {string} changelog @param {string} version
 */
export function notes(changelog, version) {
  const at = changelog.split("\n").findIndex((l) => l.startsWith(`## ${version} `));
  if (at < 0) throw new Error(`The changelog has no section for ${version}.`);
  const rest = changelog.split("\n").slice(at + 1);
  const end = rest.findIndex((l) => l.startsWith("## "));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv[2] === "notes") {
    try {
      console.log(notes(readFileSync("CHANGELOG.md", "utf8"), process.argv[3] ?? ""));
    } catch (e) {
      fail(e.message);
    }
    process.exit(0);
  }
  const kind = process.argv[2];
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  let version;
  let changelog;
  try {
    version = next(pkg.version, kind);
    changelog = promote(
      readFileSync("CHANGELOG.md", "utf8"),
      version,
      new Date().toISOString().slice(0, 10),
    );
  } catch (e) {
    fail(e.message);
  }
  if (out("git", ["branch", "--show-current"]) !== "main") fail("Release from main.");
  if (out("git", ["status", "--porcelain"])) fail("Commit or stash what has changed first.");
  run("git", ["fetch", "--quiet", "origin", "main", "--tags"]);
  if (out("git", ["rev-parse", "HEAD"]) !== out("git", ["rev-parse", "origin/main"]))
    fail("main isn't origin/main: pull or push first.");
  if (out("git", ["tag", "--list", `v${version}`])) fail(`v${version} is tagged already.`);
  console.log(`Releasing ${pkg.name} ${pkg.version} → ${version} (${kind}).`);

  run("pnpm", ["test"]);
  run("pnpm", ["test:browser"]);
  run("pnpm", ["test:e2e"]);

  writeFileSync("package.json", JSON.stringify({ ...pkg, version }, null, 2) + "\n");
  writeFileSync("CHANGELOG.md", changelog);
  run("pnpm", ["exec", "prettier", "--write", "CHANGELOG.md"]);
  run("git", ["commit", "--quiet", "-am", `Release ${version}`]);
  run("git", ["tag", `v${version}`]);
  run("git", ["push", "--quiet", "origin", "main", `v${version}`]);
  console.log(
    `Pushed ${version} and its tag: the Release workflow publishes it to npm and GitHub.\n` +
      `https://github.com/HeyAnurAI/voice/actions/workflows/release.yml`,
  );
}
