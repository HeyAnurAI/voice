/**
 * Fetches recorded turns of real people, each pause and each true end labelled, for the replay
 * in real-speech.ts: the English validation turns of LiveKit's eot-bench
 * (huggingface.co/datasets/livekit/eot-bench-data, CC BY 4.0). 2,288 turns, 4.8 hours: 591 MB to
 * fetch, written as one 16 kHz WAV a turn (530 MB) beside turns.json, which has each turn's
 * pauses and words. The fetched files are checked against the hashes here, then removed.
 *
 *   node scripts/real-speech/fetch.ts [<folder>]
 *
 * The folder is `eot-bench-en` in the models folder (`VOICE_DIR`, or the shared one) when left out.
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
const FROM = `https://huggingface.co/datasets/livekit/eot-bench-data/resolve/${REVISION}/data/en`;
const FILES = [
  {
    name: "validation-00000-of-00002.parquet",
    sha256: "52bf7ff71e83d0214d744693839f8a6b14e78e0f26db20dfdb7f589453a50103",
  },
  {
    name: "validation-00001-of-00002.parquet",
    sha256: "9737b395ee1ee3479cbbc9ee58490e9526b82412d8e1827b5084c4d876f04a8b",
  },
];

/** Where the turns are kept when no folder is named. */
export const defaultTurnsDir = () =>
  path.join(process.env.VOICE_DIR ?? defaultVoiceDir(), "eot-bench-en");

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

export async function fetchTurns(folder: string): Promise<void> {
  mkdirSync(folder, { recursive: true });
  const turns: Turn[] = [];
  for (const { name, sha256 } of FILES) {
    const file = path.join(folder, name);
    process.stderr.write(`Fetching ${name}\n`);
    await fetchTo(`${FROM}/${name}`, file, sha256);
    turns.push(...(await unpack(file, folder)));
    rmSync(file);
  }
  writeFileSync(
    path.join(folder, "turns.json"),
    JSON.stringify({ source: "livekit/eot-bench-data, en, validation", revision: REVISION, turns }),
  );
  const hours = turns.reduce((s, t) => s + t.duration, 0) / 3600;
  console.log(`${String(turns.length)} turns, ${hours.toFixed(1)} hours, in ${folder}.`);
}

if (import.meta.url === `file://${process.argv[1] ?? ""}`) {
  const folder = process.argv[2] ?? defaultTurnsDir();
  if (existsSync(path.join(folder, "turns.json")))
    console.log(`The turns are in ${folder} already: remove turns.json there to fetch them again.`);
  else await fetchTurns(folder);
}
