import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SpeakingPart } from "./parts.ts";
import { defaultVoiceDir } from "./engine.ts";
import { RATE } from "../audio.ts";

/** Who says the lines: one of the engine's speaking parts, or an ElevenLabs voice. */
export type WavVoice =
  | { part: SpeakingPart; voice?: string; dir?: string }
  | {
      elevenLabs: {
        /** The voice's id, from elevenlabs.io. */
        voice: string;
        /** `ELEVENLABS_API_KEY` when left out. */
        apiKey?: string;
        /** `eleven_multilingual_v2` when left out. */
        model?: string;
      };
    };

export type MakeWavsOptions = {
  /** Each line to say. "…" (or "...") in one is a pause, the voice carrying on after it. */
  lines: readonly string[];
  /** The folder the WAVs go in, made if it isn't there. */
  out: string;
  /** Who says them. */
  by: WavVoice;
  /** How long a pause is, in ms; 1500 by default. */
  pauseMs?: number;
};

/** One WAV for each line, named after its words: "what-are-the-risks-here.wav". Gives the files. */
export async function makeWavs({
  lines,
  out,
  by,
  pauseMs = 1500,
}: MakeWavsOptions): Promise<string[]> {
  await mkdir(out, { recursive: true });
  const say = await sayer(by);
  const files: string[] = [];
  const taken = new Set<string>();
  for (const line of lines) {
    const pieces = line.split(/\s*(?:…|\.\.\.)\s*/);
    let pcm: Int16Array<ArrayBufferLike> = new Int16Array(0);
    let rate = RATE;
    for (let i = 0; i < pieces.length; i++) {
      const text = pieces[i]?.trim() ?? "";
      if (text) {
        const said = await say(text, {
          before: pieces.slice(0, i).join(" ").trim(),
          after: pieces
            .slice(i + 1)
            .join(" ")
            .trim(),
        });
        rate = said.rate;
        pcm = join(pcm, trim(said.pcm, { front: i > 0, back: i < pieces.length - 1 }));
      }
      if (i < pieces.length - 1)
        pcm = join(pcm, new Int16Array(Math.round((pauseMs / 1000) * rate)));
    }
    let name = slug(line) || "line";
    for (let n = 2; taken.has(name); n++) name = `${slug(line)}-${String(n)}`;
    taken.add(name);
    const file = path.join(out, `${name}.wav`);
    await writeFile(file, wavOf(pcm, rate));
    files.push(file);
  }
  return files;
}

type Said = { pcm: Int16Array<ArrayBufferLike>; rate: number };
type Say = (text: string, around: { before: string; after: string }) => Promise<Said>;

async function sayer(by: WavVoice): Promise<Say> {
  if ("elevenLabs" in by) {
    const { voice, model = "eleven_multilingual_v2" } = by.elevenLabs;
    const apiKey = by.elevenLabs.apiKey ?? process.env.ELEVENLABS_API_KEY;
    if (!apiKey) throw new Error("ElevenLabs needs a key: ELEVENLABS_API_KEY, or apiKey.");
    return async (text, { before, after }) => {
      const res = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=pcm_16000`,
        {
          method: "POST",
          headers: { "xi-api-key": apiKey, "content-type": "application/json" },
          // Told what comes before and after, the voice carries on through a pause rather than
          // ending each piece as a whole sentence.
          body: JSON.stringify({
            text,
            model_id: model,
            ...(before ? { previous_text: before } : {}),
            ...(after ? { next_text: after } : {}),
          }),
        },
      );
      if (!res.ok)
        throw new Error(`ElevenLabs answered ${String(res.status)}: ${await res.text()}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { pcm: new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2)), rate: RATE };
    };
  }
  const { part, voice } = by;
  const dir = by.dir ?? defaultVoiceDir();
  await part.ready({ dir, fetching: () => undefined });
  return async (text) => {
    const pieces: Uint8Array[] = [];
    await part.speak(text, { dir, piece: (wav) => pieces.push(wav), ...(voice ? { voice } : {}) });
    let pcm: Int16Array<ArrayBufferLike> = new Int16Array(0);
    let rate = RATE;
    for (const wav of pieces) {
      const read = readWav(wav);
      rate = read.rate;
      pcm = join(pcm, read.pcm);
    }
    return { pcm, rate };
  };
}

/** A WAV's sound as 16-bit, one channel (the first, where there are more). */
export function readWav(wav: Uint8Array): Said {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let rate = RATE;
  let channels = 1;
  let bits = 16;
  let float = false;
  for (let at = 12; at + 8 <= wav.length;) {
    const id = String.fromCharCode(...wav.subarray(at, at + 4));
    const size = view.getUint32(at + 4, true);
    if (id === "fmt ") {
      float = view.getUint16(at + 8, true) === 3;
      channels = view.getUint16(at + 10, true);
      rate = view.getUint32(at + 12, true);
      bits = view.getUint16(at + 22, true);
    } else if (id === "data") {
      const step = (bits / 8) * channels;
      const n = Math.floor(Math.min(size, wav.length - at - 8) / step);
      const pcm = new Int16Array(n);
      for (let i = 0; i < n; i++) {
        const p = at + 8 + i * step;
        pcm[i] = float
          ? Math.max(-32768, Math.min(32767, Math.round(view.getFloat32(p, true) * 32767)))
          : bits === 16
            ? view.getInt16(p, true)
            : (view.getUint8(p) - 128) << 8;
      }
      return { pcm, rate };
    }
    at += 8 + size + (size % 2);
  }
  throw new Error("Not a WAV this can read.");
}

/** 16-bit, one channel. */
export function wavOf(pcm: Int16Array<ArrayBufferLike>, rate: number): Uint8Array {
  const wav = new Uint8Array(44 + pcm.length * 2);
  const view = new DataView(wav.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) wav[at + i] = s.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, pcm[i] ?? 0, true);
  return wav;
}

function join(a: Int16Array<ArrayBufferLike>, b: Int16Array<ArrayBufferLike>): Int16Array {
  const all = new Int16Array(a.length + b.length);
  all.set(a);
  all.set(b, a.length);
  return all;
}

/** The silence a voice leaves at an end that a pause meets, but for 50 ms: the pause is the pause. */
function trim(
  pcm: Int16Array<ArrayBufferLike>,
  { front, back }: { front: boolean; back: boolean },
): Int16Array {
  let top = 0;
  for (const v of pcm) top = Math.max(top, Math.abs(v));
  const loud = (v: number) => Math.abs(v) > top * 0.02;
  const keep = 800;
  let from = 0;
  let to = pcm.length;
  if (front) {
    while (from < pcm.length && !loud(pcm[from] ?? 0)) from++;
    from = Math.max(0, from - keep);
  }
  if (back) {
    while (to > from && !loud(pcm[to - 1] ?? 0)) to--;
    to = Math.min(pcm.length, to + keep);
  }
  return pcm.slice(from, to);
}

const slug = (line: string) =>
  line
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
