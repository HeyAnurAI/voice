/**
 * Checks that every model file the engine fetches is still there, at its pinned revision, with
 * the hash it is checked against: an upstream repo whose history is rewritten breaks first
 * runs, and this finds that without downloading the models. Run on a schedule in CI, and by
 * `pnpm check:downloads` (after `pnpm build`).
 */
import { createHash } from "node:crypto";
import { HEAR_FILES, HEAR_FROM } from "../dist/node/models/moonshine.js";
import { TURN_FILES, TURN_FROM } from "../dist/node/models/parakeet.js";
import { KEPT, PTTS_BUILDS, PTTS_FROM } from "../dist/node/models/phonon.js";
import { SPEECH_FILE, SPEECH_FROM, SPEECH_SHA256 } from "../dist/node/models/silero.js";
import { FILE, FROM, SHA256 } from "../dist/node/models/smart-turn.js";

const pins = [
  ...HEAR_FILES.map((f) => ({ url: HEAR_FROM + f.name, sha256: f.sha256 })),
  ...TURN_FILES.map((f) => ({ url: TURN_FROM + f.name, sha256: f.sha256 })),
  { url: SPEECH_FROM + SPEECH_FILE, sha256: SPEECH_SHA256 },
  { url: FROM + FILE, sha256: SHA256 },
  KEPT,
  ...Object.values(PTTS_BUILDS).map((b) => ({ url: PTTS_FROM + b.file, sha256: b.sha256 })),
];

const json = async (url) => {
  // In CI, GitHub's API is asked with the run's token: unauthenticated calls are rate-limited.
  const token = url.startsWith("https://api.github.com/") ? process.env.GITHUB_TOKEN : undefined;
  const res = await fetch(url, {
    headers: { accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw new Error(`HTTP ${String(res.status)} for ${url}`);
  return res.json();
};

/** The file's sha256 as its host lists it; a small file not stored as LFS is hashed. */
async function hashOf(url) {
  const hf = /^https:\/\/huggingface\.co\/(.+?)\/resolve\/([0-9a-f]{40})\/(.+)$/.exec(url);
  if (hf) {
    const [, repo, rev, file] = hf;
    const dir = file.includes("/") ? `/${file.slice(0, file.lastIndexOf("/"))}` : "";
    const tree = await json(`https://huggingface.co/api/models/${repo}/tree/${rev}${dir}`);
    const entry = tree.find((e) => e.path === file);
    if (!entry) throw new Error("not at that revision");
    if (entry.lfs?.oid) return entry.lfs.oid;
  }
  const gh = /^https:\/\/github\.com\/(.+?)\/releases\/download\/([^/]+)\/(.+)$/.exec(url);
  if (gh) {
    const [, repo, tag, file] = gh;
    const release = await json(`https://api.github.com/repos/${repo}/releases/tags/${tag}`);
    const asset = release.assets.find((a) => a.name === file);
    if (!asset) throw new Error("not in that release");
    if (asset.digest) return asset.digest.replace(/^sha256:/, "");
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
  return createHash("sha256")
    .update(Buffer.from(await res.arrayBuffer()))
    .digest("hex");
}

let bad = 0;
for (const pin of pins) {
  let why = "";
  try {
    const got = await hashOf(pin.url);
    if (got !== pin.sha256) why = `hash is ${got}`;
  } catch (e) {
    why = e instanceof Error ? e.message : String(e);
  }
  if (why) bad++;
  console.log(`${why ? "BAD" : "ok "} ${pin.url}${why ? `\n    ${why}` : ""}`);
}
if (bad) {
  console.error(
    `${String(bad)} of ${String(pins.length)} pinned downloads can't be fetched as pinned.`,
  );
  process.exit(1);
}
console.log(`All ${String(pins.length)} pinned downloads are there, as pinned.`);
