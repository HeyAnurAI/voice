/**
 * What a recording made outside the library says about a turn: where the line that was played
 * sits in it, where the person's voice ends, and where the reply's first sound is. Nothing here
 * reads the library's clock; heard.ts sets these beside the library's own figures.
 *
 * The person's last sound and the reply's first are found by one rule on the one recording,
 * the speech-frame rule of Popoca Moran et al. (2026, arXiv:2611.19118): 20 ms frames at
 * -44.3 dBFS or louder; for the reply, frames under 0.3 s apart are one run and the first run of
 * 0.6 s or more is the reply; for the line, the last such frame no later than 0.5 s after the
 * dataset's end-of-turn mark. Two other ends are given beside it, because the answer moves with
 * where a voice is said to end: the dataset's mark itself, and the last sample at 3% of the
 * line's peak, which is what scripts/latency's own test takes for the last word.
 */

/** A speech frame's length, and how loud one is at least. */
const FRAME_S = 0.02;
const SPEECH = 10 ** (-44.3 / 20);
/** Speech frames closer than this are one run; a run this long is a reply. */
const JOIN_S = 0.3;
const RUN_S = 0.6;
/** How long after the dataset's mark the line's last speech frame may be. */
const AFTER_MARK_S = 0.5;

/** How loud (RMS) each whole frame of `size` samples is, from `from` up to `to`. */
export function loudness(x: Float32Array, size: number, from = 0, to = x.length): Float32Array {
  const n = Math.max(0, Math.floor((Math.min(to, x.length) - from) / size));
  const out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let sum = 0;
    for (let i = from + f * size, end = i + size; i < end; i++) sum += (x[i] ?? 0) ** 2;
    out[f] = Math.sqrt(sum / size);
  }
  return out;
}

/** How alike `a` from `at` and `b` are, over `n` samples of `b` from `from`: 1 is the same sound. */
function alike(a: Float32Array, at: number, b: Float32Array, from: number, n: number): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[at + from + i] ?? 0;
    const y = b[from + i] ?? 0;
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return ab / (Math.sqrt(aa * bb) + 1e-12);
}

/**
 * Where `line` sits in `recording`, looked for between `from` and `to` (samples), by the part
 * of the line before `headEnd`: the reply may sound before the file has played out. Loudness in
 * 10 ms steps finds the few likeliest places, and the samples themselves settle it.
 */
export function place(
  recording: Float32Array,
  line: Float32Array,
  rate: number,
  { from, to, headEnd }: { from: number; to: number; headEnd: number },
): { at: number; sure: number } {
  const step = Math.round(rate * 0.01);
  const head = Math.min(headEnd, line.length);
  const shape = loudness(line, step, 0, head);
  const start = Math.max(0, from);
  const room = loudness(recording, step, start, Math.min(recording.length, to + head));
  // Each place a step apart, by how alike the loudness is there.
  const places: { k: number; score: number }[] = [];
  for (let k = 0; k + shape.length <= room.length; k++)
    places.push({ k, score: alike(room, k, shape, 0, shape.length) });
  places.sort((a, b) => b.score - a.score);
  // The samples, over the loudest second of the line's head, around the five likeliest.
  let top = 0;
  for (let f = 1; f < shape.length; f++) if ((shape[f] ?? 0) > (shape[top] ?? 0)) top = f;
  const n = Math.min(head, rate);
  const part = Math.max(0, Math.min(head - n, top * step - Math.floor(n / 2)));
  let best = { at: start, sure: -1 };
  const tried = new Set<number>();
  for (const p of places.slice(0, 5)) {
    const centre = start + p.k * step;
    for (let at = Math.max(0, centre - 2 * step); at <= centre + 2 * step; at++) {
      if (tried.has(at)) continue;
      tried.add(at);
      const sure = alike(recording, at, line, part, n);
      if (sure > best.sure) best = { at, sure };
    }
  }
  // How sure, over the whole head.
  return { at: best.at, sure: alike(recording, best.at, line, 0, head) };
}

/** The reply's first sound in `x` from `from` up to `to`: a sample, or null when there is none. */
export function replyStart(x: Float32Array, rate: number, from: number, to: number): number | null {
  const size = Math.round(rate * FRAME_S);
  const level = loudness(x, size, from, to);
  let start = -1;
  let last = -1;
  for (let f = 0; f < level.length; f++) {
    if ((level[f] ?? 0) < SPEECH) continue;
    if (start < 0 || (f - last) * FRAME_S >= JOIN_S) start = f;
    last = f;
    if ((f - start + 1) * FRAME_S >= RUN_S) return from + start * size;
  }
  return null;
}

/** Where the line's voice ends by the same rule: the sample after its last speech frame, or null. */
export function lastSpeech(line: Float32Array, rate: number, markS: number): number | null {
  const size = Math.round(rate * FRAME_S);
  const level = loudness(line, size);
  const cap = Math.min(level.length, Math.floor((markS + AFTER_MARK_S) / FRAME_S));
  for (let f = cap - 1; f >= 0; f--) if ((level[f] ?? 0) >= SPEECH) return (f + 1) * size;
  return null;
}

/** The line's last sample at 3% of its peak or over: the last word as scripts/latency takes it. */
export function lastLoud(line: Float32Array): number {
  let peak = 0;
  for (const v of line) peak = Math.max(peak, Math.abs(v));
  let last = line.length - 1;
  while (last > 0 && Math.abs(line[last] ?? 0) < peak * 0.03) last--;
  return last;
}

/** One turn as heard: milliseconds from each end of the voice to the reply's first sound. */
export type Heard = {
  /** How sure the line's place in the recording is: 1 is an exact copy. */
  sure: number;
  /** From the voice's last speech frame, by the rule that finds the reply; null without one. */
  sameRuleMs: number | null;
  /** From the dataset's end-of-turn mark. */
  fromMarkMs: number;
  /** From the last sample at 3% of the line's peak. */
  fromLastLoudMs: number;
};

/**
 * A turn in the recording: the line is found, taken out of the recording, and the first sound
 * left after the dataset's mark is the reply. `from` and `to` bound where the line may start,
 * `stop` is where the next line may begin; null when no reply is heard before then.
 */
export function heard(
  recording: Float32Array,
  line: Float32Array,
  rate: number,
  { from, to, stop, markS }: { from: number; to: number; stop: number; markS: number },
): Heard | null {
  const mark = Math.round(markS * rate);
  const { at, sure } = place(recording, line, rate, { from, to, headEnd: mark });
  // The line at the loudness it has in the recording, taken away: what is left is the page's.
  let both = 0;
  let own = 0;
  for (let i = 0; i < mark; i++) {
    both += (recording[at + i] ?? 0) * (line[i] ?? 0);
    own += (line[i] ?? 0) ** 2;
  }
  const gain = both / (own + 1e-12);
  const end = Math.min(recording.length, stop);
  const rest = recording.slice(0, end);
  for (let i = 0; i < line.length && at + i < end; i++)
    rest[at + i] = (rest[at + i] ?? 0) - gain * (line[i] ?? 0);
  const reply = replyStart(rest, rate, at + mark, end);
  if (reply === null) return null;
  const ms = (samples: number) => Math.round((samples / rate) * 1000);
  const voice = lastSpeech(line, rate, markS);
  return {
    sure,
    sameRuleMs: voice === null ? null : ms(reply - (at + voice)),
    fromMarkMs: ms(reply - (at + mark)),
    fromLastLoudMs: ms(reply - (at + lastLoud(line))),
  };
}

/** The middle value; NaN of none. */
export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? (s[mid] ?? NaN) : ((s[mid - 1] ?? NaN) + (s[mid] ?? NaN)) / 2;
}
