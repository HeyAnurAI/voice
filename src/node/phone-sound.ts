/**
 * Sound as phone lines carry it, G.711 μ-law at 8 kHz, and as everything here takes it: 16-bit at
 * 16 kHz.
 */

const BIAS = 0x84;
const LOUDEST = 32_635;

/** Each of μ-law's 256 bytes as a 16-bit sample. */
const DECODED = Int16Array.from({ length: 256 }, (_, byte) => {
  const b = ~byte & 0xff;
  const size = (((b & 0x0f) << 3) + BIAS) << ((b >> 4) & 7);
  return b & 0x80 ? BIAS - size : size - BIAS;
});

export const fromMulaw = (bytes: Uint8Array): Int16Array =>
  Int16Array.from(bytes, (b) => DECODED[b] ?? 0);

export const toMulaw = (pcm: Int16Array): Uint8Array =>
  Uint8Array.from(pcm, (v) => {
    const sign = v < 0 ? 0x80 : 0;
    const size = Math.min(LOUDEST, Math.abs(v)) + BIAS;
    const power = 31 - Math.clz32(size) - 7;
    return ~(sign | (power << 4) | ((size >> (power + 3)) & 0x0f)) & 0xff;
  });

/** How many samples of the sound go into one: more is a sharper cut, and a later one. */
const TAPS = 63;
/** What is over this, of 16 kHz sound, 8 kHz can't hold. */
const CUTOFF = 3700 / 16_000;
const WEIGHTS = (() => {
  const w = Float64Array.from({ length: TAPS }, (_, i) => {
    const x = i - (TAPS - 1) / 2;
    const sinc = x === 0 ? 2 * CUTOFF : Math.sin(2 * Math.PI * CUTOFF * x) / (Math.PI * x);
    return sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (TAPS - 1)));
  });
  const all = w.reduce((a, b) => a + b, 0);
  return w.map((v) => v / all);
})();

/** Sound at 16 kHz without what 8 kHz can't hold, a stretch after another with no seam. */
function smoothed(): (sound: Float64Array) => Float64Array {
  let before = new Float64Array(TAPS - 1);
  return (sound) => {
    const all = new Float64Array(before.length + sound.length);
    all.set(before);
    all.set(sound, before.length);
    before = all.slice(all.length - before.length);
    return Float64Array.from({ length: sound.length }, (_, i) => {
      let sum = 0;
      for (let t = 0; t < TAPS; t++) sum += (all[i + t] ?? 0) * (WEIGHTS[t] ?? 0);
      return sum;
    });
  };
}

const int16 = (v: number) => Math.max(-32_768, Math.min(32_767, Math.round(v)));

/** 8 kHz sound made 16 kHz as it comes: one for each stream, as it remembers the last of it. */
export function doubled(): (pcm: Int16Array) => Int16Array {
  const smooth = smoothed();
  return (pcm) => {
    const spread = new Float64Array(pcm.length * 2);
    pcm.forEach((v, i) => (spread[i * 2] = v * 2));
    return Int16Array.from(smooth(spread), int16);
  };
}

/** 16 kHz sound made 8 kHz as it comes, an even number of samples at a time. */
export function halved(): (pcm: Int16Array) => Int16Array {
  const smooth = smoothed();
  return (pcm) => {
    const sound = smooth(Float64Array.from(pcm));
    return Int16Array.from({ length: pcm.length / 2 }, (_, i) => int16(sound[i * 2] ?? 0));
  };
}
