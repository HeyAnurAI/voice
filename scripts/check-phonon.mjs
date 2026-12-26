/**
 * Fetches Phonon as a first run does and has it say a sentence, on this computer: run on Linux
 * in CI, and by hand after `pnpm build` where its runner is new.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { phonon } from "../dist/node/models/phonon.js";
import { defaultEngine } from "../dist/node/index.js";

const dir = await mkdtemp(path.join(tmpdir(), "voice-phonon-"));
try {
  const { speak } = await defaultEngine({ dir }).models();
  if (speak.chosen !== "phonon-31m-en")
    throw new Error(`${String(speak.chosen)} was picked to speak, not Phonon.`);
  const part = phonon();
  await part.ready({ dir, fetching: () => undefined });
  const wavs = [];
  const from = performance.now();
  await part.speak("Voice can speak on this computer.", { dir, piece: (w) => wavs.push(w) });
  const took = Math.round(performance.now() - from);
  const wav = Buffer.concat(wavs);
  // Sound, not only a WAV: some of its 16-bit samples are loud.
  let loudest = 0;
  for (let i = 44; i + 1 < wav.length; i += 2)
    loudest = Math.max(loudest, Math.abs(wav.readInt16LE(i)));
  if (wav.subarray(0, 4).toString() !== "RIFF" || wav.length < 40_000 || loudest < 1000)
    throw new Error(`Not speech: ${String(wav.length)} bytes, loudest ${String(loudest)}.`);
  // Kept loaded: the same sentence in pieces, the first of them sooner than the whole. Where the
  // computer is too slow for that it is one piece, from the runner.
  await part.warm({ dir });
  const pieces = [];
  let first = 0;
  const again = performance.now();
  await part.speak("Voice can speak on this computer.", {
    dir,
    stream: true,
    piece: (w) => {
      first ||= Math.round(performance.now() - again);
      pieces.push(w);
    },
  });
  if (!pieces.length) throw new Error("Nothing was said as it was made.");
  await part.close();
  console.log(`As it is made: ${String(pieces.length)} pieces, the first in ${String(first)} ms.`);
  console.log(
    `Phonon speaks on ${process.platform} ${process.arch}: ${String(wav.length)} bytes in ${String(took)} ms.`,
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
