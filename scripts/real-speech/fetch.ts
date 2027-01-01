/**
 * Fetches recorded turns of real people, each pause and each true end labelled, for the replay
 * in real-speech.ts: the English validation turns of LiveKit's eot-bench
 * (huggingface.co/datasets/livekit/eot-bench-data, CC BY 4.0). 2,288 turns, 4.8 hours: 591 MB to
 * fetch, written as one 16 kHz WAV a turn (530 MB) beside turns.json, which has each turn's
 * pauses and words. The fetched files are checked against the hashes here, then removed.
 *
 *   node scripts/real-speech/fetch.ts [<folder>] [--lang de]
 *
 * The folder is `eot-bench-en` in the models folder (`VOICE_DIR`, or the shared one) when left
 * out. `--lang` fetches another language's 400 turns instead (de, es, fr, it, nl or pt), into
 * `eot-bench-<lang>`: turns no wait was fitted on, for `pnpm eval:real --lang`.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { asyncBufferFromFile, parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { RATE } from "../../src/audio.ts";
import { defaultVoiceDir } from "../../src/node/engine.ts";
import { fetchTo } from "../../src/node/fetch-to.ts";
import { readWav, wavOf } from "../../src/node/wavs.ts";
import type { Turn } from "./score.ts";

/** The dataset as it was on 2026-11-13: pinned, so the turns and their labels can't change. */
export const REVISION = "ae834af9e9bddf73d1f550c190aaeb99bf31f523";
const FROM = `https://huggingface.co/datasets/livekit/eot-bench-data/resolve/${REVISION}/data`;
/** Each language's files, and their SHA-256 as the dataset publishes them. */
const FILES: Record<string, { name: string; sha256: string }[]> = {
  en: [
    {
      name: "validation-00000-of-00002.parquet",
      sha256: "52bf7ff71e83d0214d744693839f8a6b14e78e0f26db20dfdb7f589453a50103",
    },
    {
      name: "validation-00001-of-00002.parquet",
      sha256: "9737b395ee1ee3479cbbc9ee58490e9526b82412d8e1827b5084c4d876f04a8b",
    },
  ],
  // The other languages the turn's hearing (Parakeet) knows: 400 turns each, about 110 MB.
  de: [one("82c6d47d218107023fecc175c92535b39c8f6d69f5d77715e9e6b27c1b2364e9")],
  es: [one("68570a61460318463e144db1ff271cb50ea3976aa2cd77e5850b56c6f26fd146")],
  fr: [one("01514d120d29ddb6b44829c48c5e4bb3e89c77345436ad41b1960f5e96001e36")],
  it: [one("b61ca0b5f92a809b705d27a9ea2343333411a71adac34caf54d74baebcc8ff0d")],
  nl: [one("b463b06e4437331b65858fce508aa68888e3b4e8168ee0af14e624a7a781c474")],
  pt: [one("17c2eb6b38b0bb245bb641e20d15c5c710d00b9993b0798d14d611eea67fc12b")],
};
function one(sha256: string) {
  return { name: "validation-00000-of-00001.parquet", sha256 };
}
/** The languages there are turns for: English, which the baseline is of, first. */
export const LANGUAGES = Object.keys(FILES);

/** Where a language's turns are kept when no folder is named. */
export const defaultTurnsDir = (lang = "en") =>
  path.join(process.env.VOICE_DIR ?? defaultVoiceDir(), `eot-bench-${lang}`);

type Row = {
  id: string;
  audio: { bytes: Uint8Array };
  duration: number;
  silence_spans: Turn["spans"];
  words: Turn["words"];
  cohort: string;
};

/** Writes each turn in a fetched file as a WAV in `folder`, and gives the turns' labels. */
export async function unpack(parquet: string, folder: string): Promise<Turn[]> {
  const turns: Turn[] = [];
  const file = await asyncBufferFromFile(parquet);
  const metadata = await parquetMetadataAsync(file);
  // A row group at a time: each holds a hundred turns' sound.
  let rowStart = 0;
  for (const group of metadata.row_groups) {
    const rowEnd = rowStart + Number(group.num_rows);
    const rows = (await parquetReadObjects({
      file,
      metadata,
      rowStart,
      rowEnd,
      columns: ["id", "audio", "duration", "silence_spans", "words", "cohort"],
      // The sound is bytes, not text.
      utf8: false,
    })) as Row[];
    for (const r of rows) {
      const { pcm, rate } = readWav(r.audio.bytes);
      if (rate !== RATE) throw new Error(`${r.id} is at ${String(rate)} Hz, not ${String(RATE)}.`);
      writeFileSync(path.join(folder, `${r.id}.wav`), wavOf(pcm, rate));
      turns.push({
        id: r.id,
        cohort: r.cohort,
        duration: r.duration,
        spans: r.silence_spans,
        words: r.words,
      });
    }
    rowStart = rowEnd;
    process.stderr.write(".");
  }
  process.stderr.write("\n");
  return turns;
}

export async function fetchTurns(folder: string, lang = "en"): Promise<void> {
  const files = FILES[lang];
  if (!files) throw new Error(`No turns for "${lang}": ${LANGUAGES.join(", ")}.`);
  mkdirSync(folder, { recursive: true });
  const turns: Turn[] = [];
  for (const { name, sha256 } of files) {
    const file = path.join(folder, name);
    process.stderr.write(`Fetching ${lang}/${name}\n`);
    await fetchTo(`${FROM}/${lang}/${name}`, file, sha256);
    turns.push(...(await unpack(file, folder)));
    rmSync(file);
  }
  writeFileSync(
    path.join(folder, "turns.json"),
    JSON.stringify({
      source: `livekit/eot-bench-data, ${lang}, validation`,
      revision: REVISION,
      turns,
    }),
  );
  const hours = turns.reduce((s, t) => s + t.duration, 0) / 3600;
  console.log(`${String(turns.length)} turns, ${hours.toFixed(1)} hours, in ${folder}.`);
}

if (import.meta.url === `file://${process.argv[1] ?? ""}`) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--lang");
  const lang = at >= 0 ? (args[at + 1] ?? "en") : "en";
  const folder = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--lang");
  const into = folder ?? defaultTurnsDir(lang);
  if (existsSync(path.join(into, "turns.json")))
    console.log(`The turns are in ${into} already: remove turns.json there to fetch them again.`);
  else await fetchTurns(into, lang);
}
