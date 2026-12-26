/** How many of the slower rate's samples each side go into one: more is a sharper cut. */
const REACH = 16;

/**
 * Sound at another rate: each sample from those around it, weighed by a windowed sinc, which
 * leaves out what the slower rate can't hold (it would come back as a buzz).
 *
 * `start`: from this sample of the result on. `more`: the sound goes on after this, so what still
 * waits on that is left out. Together they do a sound a piece at a time, with no seams.
 */
export function resampled(
  sound: Float32Array,
  from: number,
  to: number,
  { start = 0, more = false }: { start?: number; more?: boolean } = {},
): Float32Array {
  if (from === to) return start ? sound.subarray(start) : sound;
  const step = from / to;
  const cutoff = Math.min(1, to / from);
  const reach = REACH / cutoff;
  const end = Math.floor(more ? (sound.length - 1 - reach) / step : sound.length / step);
  const out = new Float32Array(Math.max(0, end - start));
  for (let i = 0; i < out.length; i++) {
    const at = (start + i) * step;
    const first = Math.max(0, Math.ceil(at - reach));
    const last = Math.min(sound.length - 1, Math.floor(at + reach));
    let sum = 0;
    let weights = 0;
    for (let j = first; j <= last; j++) {
      const x = (j - at) * cutoff;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / REACH));
      sum += (sound[j] ?? 0) * w;
      weights += w;
    }
    out[i] = weights ? sum / weights : 0;
  }
  return out;
}
