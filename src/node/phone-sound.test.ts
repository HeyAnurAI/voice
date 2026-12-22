import { describe, expect, it } from "vitest";
import { doubled, fromMulaw, halved, toMulaw } from "./phone-sound.ts";

const tone = (hz: number, rate: number, n: number) =>
  Int16Array.from({ length: n }, (_, i) =>
    Math.round(10_000 * Math.sin((2 * Math.PI * hz * i) / rate)),
  );
const loudest = (pcm: Int16Array) => pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
/** Given in stretches of `size`, as it comes. */
const inStretches = (pcm: Int16Array, size: number, through: (p: Int16Array) => Int16Array) => {
  const out: number[] = [];
  for (let at = 0; at < pcm.length; at += size) out.push(...through(pcm.slice(at, at + size)));
  return Int16Array.from(out);
};

describe("a phone line's sound", () => {
  it("is G.711 μ-law, by its own table", () => {
    expect([...fromMulaw(Uint8Array.from([0x00, 0x80, 0xff, 0x7f, 0x8f, 0xf0]))]).toEqual([
      -32124, 32124, 0, 0, 16764, 120,
    ]);
    expect([...toMulaw(Int16Array.from([0, 32767, -32768, 120, -120]))]).toEqual([
      0xff, 0x80, 0x00, 0xf0, 0x70,
    ]);
    // Every byte comes back as it was, but for the second zero.
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect([...toMulaw(fromMulaw(all))].filter((b, i) => b !== i)).toEqual([0xff]);
  });

  it("is doubled and halved with no seam between stretches", () => {
    const line = tone(1000, 8000, 1600);
    const whole = doubled()(line);
    expect(whole).toHaveLength(3200);
    expect(inStretches(line, 160, doubled())).toEqual(whole);
    expect(loudest(whole.slice(200, 3000))).toBeGreaterThan(9_800);
    const back = halved()(whole);
    expect(inStretches(whole, 320, halved())).toEqual(back);
    expect(loudest(back.slice(100))).toBeGreaterThan(9_800);
    expect(loudest(back.slice(100))).toBeLessThan(10_200);
  });

  it("leaves out what a phone line can't hold, rather than folding it back", () => {
    expect(loudest(halved()(tone(6000, 16_000, 3200)).slice(100))).toBeLessThan(60);
  });
});
