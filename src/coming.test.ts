import { describe, expect, it } from "vitest";
import { coming } from "./coming.ts";
import { wavOf } from "./node/wavs.ts";

const RATE = 16_000;
const part = (ms: number, loud: number) =>
  new Uint8Array(wavOf(new Int16Array((ms / 1000) * RATE).fill(loud * 32767), RATE)).buffer;
async function* of(...wavs: ArrayBuffer[]) {
  for (const wav of wavs) {
    yield wav;
    await new Promise((r) => setTimeout(r, 5));
  }
}
const whole = async (sound: Awaited<ReturnType<typeof coming>>) => {
  while (sound && !sound.done) await new Promise((r) => setTimeout(r, 5));
  return sound;
};

describe("a sound still being made", () => {
  it("is ready with its first piece, about as long as expected until all of it is here", async () => {
    const sound = await coming(of(part(100, 0.5), part(200, 0.5)), { ms: 900 });
    expect(sound).toMatchObject({ rate: RATE, done: false, ms: 900 });
    expect(sound?.pieces).toHaveLength(1);
    expect(await whole(sound)).toMatchObject({ done: true, ms: 300 });
  });

  it("is none when nothing was made, and what came when it broke off", async () => {
    expect(await coming(of(), { ms: 900 })).toBeNull();
    const broken = (async function* () {
      yield part(100, 0.5);
      await Promise.resolve();
      throw new Error("gone");
    })();
    expect(await whole(await coming(broken, { ms: 900 }))).toMatchObject({ done: true, ms: 100 });
  });

  it("keeps its pauses, and only so much of the silence after its last word", async () => {
    const wavs = () =>
      of(part(50, 0), part(100, 0.5), part(300, 0), part(100, 0.5), part(400, 0), part(400, 0));
    expect((await whole(await coming(wavs(), { ms: 0 })))?.ms).toBe(1350);
    expect((await whole(await coming(wavs(), { ms: 0, tail: 100 })))?.ms).toBe(650);
  });
});
