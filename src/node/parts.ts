/**
 * A voice's parts, each behind one shape, so the model under any of them can be
 * changed alone and the rest never knows (2026-12-08). A part says how it
 * gets ready (its files, fetched behind the app) and does its one job. Hearing and
 * speaking are streams: a part that can't stream yet gives everything at the end,
 * through the same calls, and one that can needs nothing else changed.
 */

/** Where a part keeps its files: the engine's folder, shared by its parts. */
export type PartContext = { dir: string };

export type ReadyContext = PartContext & {
  /** Say a fetch has started, so the app can show its progress. */
  fetching: () => void;
  /** Ends a fetch under way: voice was switched off. */
  signal?: AbortSignal;
};

/** Get ready: fetch what it needs into `dir`, if it isn't there. */
type Ready = (context: ReadyContext) => Promise<void>;

import type { VoiceInfo } from "../catalog.ts";
import { FRAME, RATE, VOICED } from "../audio.ts";

export type { VoiceInfo };

/** What a picker shows of a part: none of it is needed to run one. */
export type PartDetails = {
  /** Its name for people: "Moonshine base". `name` when left out. */
  label?: string;
  /** What it is good for, in a few words: "Quick, for captions". */
  about?: string;
  /** Its model's licence, as its makers give it: "MIT". */
  licence?: string;
  /** The service what it hears or says is sent to ("Deepgram"); nothing for a part on this computer. */
  sendsTo?: string;
  /** Whether its files are here, without fetching them; unknown when left out. */
  has?: (context: PartContext) => Promise<boolean>;
  /** Remove the files it fetched, and only those. Without it, they stay. */
  remove?: (context: PartContext) => Promise<void>;
  /** Let go of what it holds: loaded models, programs it started. It gets ready again when asked. */
  close?: () => Promise<void>;
};

/** Hearing: sound in, words out. */
export type HearingPart = PartDetails & {
  name: string;
  /** About how much it fetches, for a download's progress; nothing for a part that fetches nothing. */
  bytes?: number;
  ready: Ready;
  /** What was said in sound at 16 kHz, one channel. */
  hear: (pcm: Float32Array, context: HearContext) => Promise<string>;
  /** Load it now, so the first thing said isn't kept waiting on that. */
  warm?: (context: PartContext) => Promise<void>;
};

/** Speaking: words in, sound out. */
export type SpeakingPart = PartDetails & {
  name: string;
  /** The voices it can speak in, for a picker; its own first choice is the first. */
  voices?: readonly VoiceInfo[];
  bytes?: number;
  ready: Ready;
  /** The text as speech, given to `context.piece` as it is made. */
  speak: (text: string, context: SpeakContext) => Promise<void>;
  /** Load it now, so the first thing said isn't kept waiting on that. */
  warm?: (context: PartContext) => Promise<void>;
};

/** Enough voice to be a word: about an eighth of a second of it. "Yes" and "stop" pass. */
export const hasSpeech = (sure: readonly number[]) => sure.filter((p) => p >= VOICED).length >= 4;

/**
 * How much of the quiet either side of the voice is kept: soft starts and ends are often
 * unvoiced. More of it is more hum to throw hearing off: 150 ms heard 60 short lines after a
 * room's hum word for word 58 times, 300 ms 45 times (2026-12-21).
 */
const AROUND_MS = 150;

/**
 * The sound from just before the first voiced 32 ms to just after the last (`sure`, one answer
 * per FRAME from its start): what is heard. Hearing scales a turn to its loudness as a whole, and
 * a short "yes" after seconds of a room's hum came back as nothing (2026-12-21). The pauses
 * inside are kept.
 */
export function voiceOnly(pcm: Float32Array, sure: readonly number[]): Float32Array {
  const first = sure.findIndex((p) => p >= VOICED);
  const last = sure.findLastIndex((p) => p >= VOICED);
  if (first < 0) return pcm;
  const around = Math.round((AROUND_MS / 1000) * RATE);
  return pcm.subarray(
    Math.max(0, first * FRAME - around),
    Math.min(pcm.length, (last + 1) * FRAME + around),
  );
}

/** How sure each 32 ms is a voice (0 to 1), for sound that follows what it was last given. */
export type Listener = (pcm: Float32Array) => Promise<number[]>;

/** Voice detection: whether sound is a person's voice, which loudness can't say. */
export type DetectingPart = PartDetails & {
  name: string;
  bytes?: number;
  ready: Ready;
  /** A listener from quiet: it remembers what it heard, so one is kept per stretch of sound. */
  listener: (context: PartContext) => Listener;
};

/**
 * The end of a turn: whether the person has finished, by the sound of it, where a pause's
 * length alone can't say. The voice falls at the end of "what are the risks here?" and
 * hangs on "can you summarize…", however long the breath after it.
 */
export type EndingPart = PartDetails & {
  name: string;
  bytes?: number;
  ready: Ready;
  /** How sure it is (0 to 1) that the turn in this sound at 16 kHz is over: its end is the turn's end. */
  finished: (pcm: Float32Array, context: PartContext) => Promise<number>;
  /** Load it now, so the first turn isn't kept waiting on that. */
  warm?: (context: PartContext) => Promise<void>;
};

export type HearContext = PartContext & {
  /** Told the words as they come, for a part that hears as the person speaks. */
  soFar?: (words: string) => void;
};

export type SpeakContext = PartContext & {
  /** Given each stretch of sound (a WAV) as it is made, in order; the whole is not given again. */
  piece: (wav: Uint8Array) => void;
  /** Which of the part's voices, by name; its own first choice when left out or unknown. */
  voice?: string;
  /**
   * Each piece is played as it comes, so the first is wanted as soon as there is one. Left out,
   * the caller may take one piece only: give the whole.
   */
  stream?: boolean;
};
