/**
 * One recorded turn played through the turn-taking as a conversation runs it, on a clock of its
 * own: the voice detector given the microphone 96 ms at a time, captions as they are heard, the
 * turn heard ahead once the sound drops, and the conversation's own rules (turn-taking.ts).
 * Shared by the replays: turn-bench.ts (the recordings in evals) and real-speech.ts (eot-bench).
 *
 * Each model's answer lands as long after it was asked as the model took here, so two runs
 * differ a little, and a busy machine answers later: a rule that ends a turn the moment an
 * answer comes then cuts fewer people off. With `timings`, each model takes a fixed time
 * instead, by how much sound it was given, and a run repeats exactly.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { said } from "../src/text.ts";
import { TICK_MS } from "../src/turn-end.ts";
import { TurnTaking, type TurnTakingOptions, type Verdict } from "../src/turn-taking.ts";
import { silero } from "../src/node/models/silero.ts";
import { parakeet } from "../src/node/models/parakeet.ts";
import { moonshine } from "../src/node/models/moonshine.ts";
import { smartTurn } from "../src/node/models/smart-turn.ts";
import { hasSpeech, voiceOnly, type HearingPart } from "../src/node/parts.ts";
import { FRAME, RATE } from "../src/audio.ts";

/** Quiet before the turn, and how long after it the replay waits for the turn to end. */
export const LEAD_S = 0.5;
export const TAIL_S = 4;

/** A model call: the voice detector, Smart Turn, the turn's hearing, a caption. */
export type Call = "detect" | "end" | "turn" | "caption";
/** How long each kind of call takes: `baseMs`, and `msPerSecond` of the sound it is given. */
export type Timings = Record<Call, { baseMs: number; msPerSecond: number }>;

export type Clip = { id: string; voice: string; pcm: Float32Array };
export type Method = TurnTakingOptions & {
  /** The rule the conversation has now: the one `pnpm eval` replays. */
  current?: boolean;
  name: string;
  /** Whether Smart Turn is asked; the pause alone decides when not. */
  asks: boolean;
  /** How long a pause ends a turn, to replay another than the conversation's. */
  pauseMs?: number;
};
export type Result = {
  /** When the turn ended, in ms from the clip's start; Infinity where it never did. */
  closedAt: number;
  heard: string;
  sure: number | null | undefined;
  /** How many times Smart Turn was asked. */
  asked: number;
};

/** A WAV's sound: 16 kHz, one channel, 16-bit. */
export function wav(file: string): Float32Array {
  const b = readFileSync(file);
  const d = b.indexOf("data") + 8;
  const n = Math.floor((b.length - d) / 2);
  return Float32Array.from({ length: n }, (_, i) => b.readInt16LE(d + i * 2) / 32768);
}

/**
 * The replay, with the models in `dir`. `timings` fixes how long each model takes; `log` is a
 * file that gets what each call took here (kind, samples given, ms), to work timings out from.
 */
export function replayer(dir: string, { timings, log }: { timings?: Timings; log?: string } = {}) {
  const at = { dir };
  const vad = silero();
  const quick = moonshine();
  const sure = parakeet();
  const ending = smartTurn();

  /** How long a call is taken to have lasted: its fixed time, or what it took here. */
  function lasted(call: Call, samples: number, tookMs: number): number {
    if (log)
      writeFileSync(log, `${call}\t${String(samples)}\t${tookMs.toFixed(1)}\n`, { flag: "a" });
    const fit = timings?.[call];
    return fit ? Math.round(fit.baseMs + (fit.msPerSecond * samples) / RATE) : tookMs;
  }

  /** As the engine hears: nothing where there is no voice, and only the voice where there is. */
  async function hearVoice(part: HearingPart, pcm: Float32Array): Promise<string> {
    const voiced = await vad.listener(at)(pcm);
    if (!hasSpeech(voiced)) return "";
    return part.hear(voiceOnly(pcm, voiced), at);
  }

  /** One model call: its answer, and how long it took, kept by what it was given. */
  const kept = new Map<string, { value: unknown; ms: number }>();
  async function timed<T>(
    call: Call,
    key: string,
    samples: number,
    run: () => Promise<T>,
  ): Promise<{ value: T; ms: number }> {
    const had = kept.get(`${call}:${key}`);
    if (had) return had as { value: T; ms: number };
    const t = performance.now();
    const value = await run();
    const one = { value, ms: lasted(call, samples, performance.now() - t) };
    kept.set(`${call}:${key}`, one);
    return one;
  }

  async function play(clip: Clip, method: Method): Promise<Result> {
    // Faint hiss, as a room has, so the floor follows something.
    let seed = 7;
    const hiss = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.001;
    const lead = Math.round(LEAD_S * RATE);
    const sound = new Float32Array(lead + clip.pcm.length + TAIL_S * RATE).map(hiss);
    for (let i = 0; i < clip.pcm.length; i++)
      sound[lead + i] = (sound[lead + i] ?? 0) + (clip.pcm[i] ?? 0);
    const ms = (sound.length / RATE) * 1000;

    const events: { at: number; run: () => void }[] = [];
    const later = (when: number, run: () => void) => events.push({ at: when, run });
    const { midMs, holdBelow, finishedMs, numberMs, words, askMs } = method;
    const turns = new TurnTaking({
      ...(midMs !== undefined ? { midMs } : {}),
      ...(holdBelow !== undefined ? { holdBelow } : {}),
      ...(finishedMs !== undefined ? { finishedMs } : {}),
      ...(numberMs !== undefined ? { numberMs } : {}),
      ...(words !== undefined ? { words } : {}),
      ...(askMs !== undefined ? { askMs } : {}),
    });
    let verdict: Verdict | null = null;
    const listener = vad.listener(at);
    let framesTaken = 0;
    const waiting: number[] = [];
    let asking = false;
    let given = 0;
    let asked = 0;
    const of = `${clip.voice}/${clip.id}`;

    for (let now = 0; now < ms; now += TICK_MS) {
      events.sort((a, b) => a.at - b.at);
      while (events[0] && events[0].at <= now) events.shift()?.run();
      const captured = Math.min(sound.length, Math.floor((now / 1000) * RATE));
      // The tap: each 32 ms as it is captured, asked about three at a time.
      while ((framesTaken + 1) * FRAME <= captured)
        waiting.push((++framesTaken * FRAME * 1000) / RATE);
      if (waiting.length >= 3 && !asking) {
        asking = true;
        const frames = waiting.splice(0).slice(-64);
        const from = Math.round(((frames[0] ?? 0) / 1000) * RATE) - FRAME;
        const pcm = sound.slice(from, from + frames.length * FRAME);
        given = from + pcm.length;
        const t = performance.now();
        const sureOf = await listener(pcm);
        const took = lasted("detect", pcm.length, performance.now() - t);
        later(now + took, () => {
          asking = false;
          turns.heardBy.add(frames, sureOf, now + took);
        });
      }
      let sum = 0;
      for (let i = Math.max(0, captured - 336); i < captured; i++) sum += (sound[i] ?? 0) ** 2;
      const level = Math.sqrt(sum / 336);
      const next = turns.listen({
        level,
        now,
        asks: method.asks,
        ...(method.pauseMs !== undefined ? { pauseMs: method.pauseMs } : {}),
      });
      if (next.ask) {
        asked++;
        const one = next.ask.verdict;
        verdict = one;
        const take = Math.min(given, Math.round((next.ask.ms / 1000) * RATE));
        const { value, ms: took } = await timed(
          "end",
          `${of}:${String(given)}:${String(take)}`,
          take,
          () => ending.finished(sound.slice(given - take, given), at),
        );
        later(now + took, () => {
          one.sure = value;
        });
      }
      if (next.hear) {
        const one = next.hear;
        const { value, ms: took } = await timed("turn", `${of}:${String(captured)}`, captured, () =>
          hearVoice(sure, sound.slice(0, captured)).catch(() => ""),
        );
        later(now + took, () => {
          one.text = value;
          if (turns.isLatest(one) && value) turns.heard(value, now + took);
        });
      }
      if (next.then === "end")
        return {
          closedAt: now - LEAD_S * 1000,
          heard: turns.lastHeard,
          sure: verdict?.at === turns.lastLoud ? verdict.sure : undefined,
          asked,
        };
      if (next.then === "caption" || next.then === "glimpse") {
        const glimpse = next.then === "glimpse";
        const { value, ms: took } = await timed(
          "caption",
          `${of}:${String(captured)}`,
          captured,
          () => hearVoice(quick, sound.slice(0, captured)).catch(() => ""),
        );
        later(now + took, () => {
          turns.captioned();
          if (!glimpse && value) turns.caption(value, now + took);
          else if (glimpse && !turns.spoke && said(value).length) turns.glimpsed(now + took);
        });
      }
    }
    return { closedAt: Infinity, heard: turns.lastHeard, sure: undefined, asked };
  }

  return {
    play,
    /** Lets go of the answers kept for the clips played so far. */
    forget: () => kept.clear(),
    close: () =>
      Promise.all([vad, quick, sure, ending].map((p) => p.close?.() ?? Promise.resolve())),
  };
}

/** Timings read from a JSON file: each call's `baseMs` and `msPerSecond`. */
export function timingsFrom(file: string): Timings {
  const all = JSON.parse(readFileSync(file, "utf8")) as Partial<Timings>;
  for (const call of ["detect", "end", "turn", "caption"] as const)
    if (typeof all[call]?.baseMs !== "number" || typeof all[call].msPerSecond !== "number")
      throw new Error(`${file} has no timing for "${call}".`);
  return all as Timings;
}
