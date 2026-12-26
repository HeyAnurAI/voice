import { RATE } from "./audio.ts";

/** A WAV's sound: 16-bit, one channel. */
export type Said = { pcm: Int16Array; rate: number };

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
