/**
 * What is said when an answer is taking a moment, so the wait isn't silence: the
 * default, which a conversation can change or turn off (`fillers`). Several, said in turn: one word after every
 * question wears. Each is neutral: it promises an answer and is not one, which
 * rules out "uh-huh" and "mm-hm", heard as yes (2026-12-10).
 */
export const FILLERS = ["Hmm.", "One sec.", "Let me look.", "Checking.", "Let me check."] as const;

/** A filler as it is shown: its words, without the full stop. */
export const fillerShown = (text: string): string => text.replace(/\.$/, "");

/**
 * Which to say next: any but the one said last, so the same words never come twice running.
 * `pick` is a number from 0 up to, not including, 1.
 */
export function nextFiller(
  last: number | null,
  count: number = FILLERS.length,
  pick = Math.random,
) {
  if (count <= 1) return 0;
  const others = Array.from({ length: count }, (_, i) => i).filter((i) => i !== last);
  return others[Math.min(others.length - 1, Math.floor(pick() * others.length))] ?? 0;
}

/** The voice draws "Hmm." out into "hmmmm": it is played this much faster (2026-12-16). */
export const fillerSpeed = (text: string): number => (text === "Hmm." ? 1.35 : 1);

/**
 * The same sound, `speed` times faster at the same pitch: short overlapping pieces, each taken
 * from about where it falls in the original, at the offset that best carries on the one before.
 */
export function faster(sound: Float32Array, speed: number, sampleRate: number): Float32Array {
  const hop = Math.round(sampleRate * 0.02);
  const seek = Math.round(sampleRate * 0.01);
  const out = new Float32Array(Math.ceil(sound.length / speed) + 2 * hop);
  let from = 0;
  for (let at = 0; ; at += hop) {
    const near = Math.round(at * speed);
    if (near >= sound.length) break;
    if (at > 0) {
      // What would have come next had the last piece gone on.
      const next = from + hop;
      let best = -Infinity;
      for (let s = Math.max(0, near - seek); s <= near + seek; s++) {
        let alike = 0;
        for (let i = 0; i < hop; i++) alike += (sound[s + i] ?? 0) * (sound[next + i] ?? 0);
        if (alike > best) {
          best = alike;
          from = s;
        }
      }
    }
    for (let i = 0; i < 2 * hop; i++) {
      // The first piece starts whole: there is nothing before it to fade over from.
      const fade = at === 0 && i < hop ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * i) / hop);
      out[at + i] = (out[at + i] ?? 0) + (sound[from + i] ?? 0) * fade;
    }
  }
  return out.subarray(0, Math.round(sound.length / speed));
}
