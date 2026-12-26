import { open } from "node:fs/promises";
import path from "node:path";

/** The voice encoder Phonon 31M's voices are made with (`embeddings_ext` in its config.json). */
const ENCODER = "ba7a5a45@300";
/** The most a voice file's header may hold: a real one is a few hundred bytes. */
const MOST_HEADER = 1024 * 1024;

type Header = Record<string, { data_offsets?: [number, number] }> & {
  __metadata__?: { model_ext?: string; sig?: string; epoch?: string };
};

/**
 * Whether a file is a Phonon voice, whole: an error that says what is wrong when it isn't.
 * `madeFor` is the encoder it was made with, where that isn't this model's: it speaks, but may
 * sound less like the person. Gradium's service makes such files since December 2026
 * (https://github.com/gradium-ai/xn-ptts/issues/509).
 */
export async function checkVoiceFile(file: string): Promise<{ madeFor: string | null }> {
  const not = (why: string) => new Error(`${file} isn't a Phonon voice file: ${why}.`);
  const at = await open(file).catch((e: unknown) => {
    const { code } = e as NodeJS.ErrnoException;
    throw new Error(
      code === "ENOENT"
        ? `There is no voice file at ${file}.`
        : `The voice file at ${file} can't be read (${code ?? String(e)}).`,
    );
  });
  try {
    const st = await at.stat();
    if (!st.isFile()) throw not("it is a folder");
    // The runner takes any other name for a recording, or for a voice of its own.
    if (path.extname(file) !== ".safetensors")
      throw not(
        "its name doesn't end in .safetensors. A recording has to be made into a voice file first",
      );
    const size = Buffer.alloc(8);
    await at.read(size, 0, 8, 0);
    const length = Number(size.readBigUInt64LE());
    if (st.size < 8 || length > MOST_HEADER) throw not("it has no safetensors header");
    if (8 + length > st.size) throw not("it is cut short");
    const text = Buffer.alloc(length);
    await at.read(text, 0, length, 8);
    let header: Header;
    try {
      header = JSON.parse(text.toString("utf8")) as Header;
    } catch {
      throw not("it has no safetensors header");
    }
    const { __metadata__: made, ...sounds } = header;
    const ends = Object.values(sounds).map((s) => s.data_offsets?.[1] ?? 0);
    if (!ends.length) throw not("there is no voice in it");
    if (8 + length + Math.max(...ends) > st.size) throw not("it is cut short");
    const encoder = made?.model_ext ?? (made?.sig ? `${made.sig}@${made.epoch ?? ""}` : null);
    return { madeFor: encoder && encoder !== ENCODER ? encoder : null };
  } finally {
    await at.close();
  }
}
