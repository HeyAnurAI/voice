// The cloud parts against the real services, with the keys set in this shell: each hears the
// recorded lines and says one, timed. Prints a table and keeps what was said in --out.
//   pnpm build && node scripts/cloud-check.mjs --out <folder>
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { cloudChoices } from "../dist/node/index.js";
import { readWav } from "../dist/node/wavs.js";

const { values } = parseArgs({ options: { out: { type: "string" } } });
const out = values.out ?? "cloud-check";
await mkdir(out, { recursive: true });
const ctx = { dir: out, fetching: () => undefined };
const here = path.dirname(new URL(import.meta.url).pathname);
const LINES = {
  "what-are-the-risks-here": "What are the risks here?",
  "tell-me-more-about-the-waitlist-email": "Tell me more about the waitlist email.",
  stop: "Stop.",
  "never-mind": "Never mind.",
};
const words = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z' ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
const rows = [];
const { hear, speak } = cloudChoices();
if (!hear.length && !speak.length)
  console.log(
    "No keys set: DEEPGRAM_API_KEY, OPENAI_API_KEY, ELEVENLABS_API_KEY, CARTESIA_API_KEY.",
  );

for (const part of hear) {
  const t0 = performance.now();
  try {
    await part.ready(ctx);
  } catch (e) {
    rows.push({ part: part.label, line: "(key)", ms: 0, result: `not ready: ${e.message}` });
    continue;
  }
  const readyMs = Math.round(performance.now() - t0);
  for (const [file, text] of Object.entries(LINES)) {
    const said = readWav(
      new Uint8Array(await readFile(path.join(here, "../test/fixtures/speech", `${file}.wav`))),
    );
    const pcm = Float32Array.from(said.pcm, (v) => v / 32768);
    const t = performance.now();
    const heard = await part.hear(pcm, ctx).catch((e) => `error: ${e.message}`);
    const ms = Math.round(performance.now() - t);
    const right = words(heard).join(" ") === words(text).join(" ");
    rows.push({
      part: part.label,
      line: text,
      ms,
      result: `${right ? "✓" : "✗"} ${heard}`,
      readyMs,
    });
  }
}

const LINE = "Sure. I moved the call to five, and told Priyanka.";
for (const part of speak) {
  try {
    await part.ready(ctx);
  } catch (e) {
    rows.push({ part: part.label, line: "(key)", ms: 0, result: `not ready: ${e.message}` });
    continue;
  }
  const pieces = [];
  const t = performance.now();
  const err = await part.speak(LINE, { ...ctx, piece: (w) => pieces.push(w) }).then(
    () => null,
    (e) => e.message,
  );
  const ms = Math.round(performance.now() - t);
  if (err || !pieces[0]) {
    rows.push({ part: part.label, line: LINE, ms, result: `error: ${err ?? "no sound"}` });
    continue;
  }
  const wav = pieces[0];
  const { pcm, rate } = readWav(wav);
  const file = path.join(out, `${part.name}.wav`);
  await writeFile(file, wav);
  rows.push({
    part: part.label,
    line: LINE,
    ms,
    result: `${(pcm.length / rate).toFixed(1)} s of sound at ${String(rate)} Hz → ${file}`,
  });
}

console.table(rows.map(({ readyMs: _, ...r }) => r));
await writeFile(path.join(out, "results.json"), JSON.stringify(rows, null, 2));
console.log(`Kept in ${path.resolve(out)}`);
