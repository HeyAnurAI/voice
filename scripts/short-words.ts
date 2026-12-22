/**
 * How many short lines ("no", "stop") go unnoticed after a long quiet, by the detector and the
 * conversation's own rules (turn-taking.ts): nobody hears a word nobody noticed. The replay
 * (turn-bench.ts) starts each line after half a second, so it can't tell.
 */
import { FRAME, RATE } from "../src/audio.ts";
import { silero } from "../src/node/models/silero.ts";
import { resampled } from "../src/node/resample.ts";
import { TICK_MS } from "../src/turn-end.ts";
import { TurnTaking } from "../src/turn-taking.ts";

const QUIET_S = 20;
/** The microphone goes to the detector three frames at a time, as in a conversation. */
const ASKED = 3 * FRAME;

/** The sound as a phone call has it: 300 Hz to 3.4 kHz, 8 kHz, 8-bit μ-law. */
export function overPhone(sound: Float32Array): Float32Array {
  const narrow = resampled(sound, RATE, 8000);
  // What is under 300 Hz taken out, twice over: a first-order high-pass.
  const keep = Math.exp((-2 * Math.PI * 300) / 8000);
  for (let pass = 0; pass < 2; pass++) {
    let was = 0;
    let out = 0;
    for (let i = 0; i < narrow.length; i++) {
      const now = narrow[i] ?? 0;
      out = keep * (out + now - was);
      was = now;
      narrow[i] = out;
    }
  }
  const mu = 255;
  const coded = narrow.map((v) => {
    const c = (Math.sign(v) * Math.log1p(mu * Math.min(1, Math.abs(v)))) / Math.log1p(mu);
    const step = Math.round(c * 127) / 127;
    return (Math.sign(step) * Math.expm1(Math.abs(step) * Math.log1p(mu))) / mu;
  });
  return resampled(coded, 8000, RATE);
}

/** How many of `lines` (16 kHz sound) begin no turn, each said after a long quiet. */
export async function unnoticed(lines: readonly Float32Array[], dir: string): Promise<number> {
  const vad = silero();
  let missed = 0;
  for (const line of lines) {
    // Faint hiss, as a room has; the same each time.
    let seed = 7;
    const hiss = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.001;
    const lead = QUIET_S * RATE;
    const sound = new Float32Array(lead + line.length + RATE).map(hiss);
    line.forEach((v, i) => (sound[lead + i] = (sound[lead + i] ?? 0) + v));
    const listener = vad.listener({ dir });
    const turns = new TurnTaking();
    let given = 0;
    for (let now = TICK_MS; now * (RATE / 1000) <= sound.length && !turns.spoke; now += TICK_MS) {
      const captured = now * (RATE / 1000);
      while (given + ASKED <= captured) {
        const at = [1, 2, 3].map((n) => ((given + n * FRAME) * 1000) / RATE);
        turns.heardBy.add(at, await listener(sound.slice(given, given + ASKED)), now);
        given += ASKED;
      }
      let sum = 0;
      for (let i = Math.max(0, captured - 336); i < captured; i++) sum += (sound[i] ?? 0) ** 2;
      turns.listen({ level: Math.sqrt(sum / 336), now, asks: false });
    }
    if (!turns.spoke) missed++;
  }
  await vad.close?.();
  return missed;
}
