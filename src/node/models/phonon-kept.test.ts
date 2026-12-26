import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KeptPhonon } from "./phonon-kept.ts";
import { readWav } from "../../wav.ts";

const dir = mkdtempSync(path.join(tmpdir(), "voice-kept-"));
writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
const any = path.join(dir, "any");
writeFileSync(any, "x");
let n = 0;
/** A stand-in for the makers' build: a frame a letter, each taking `ms`. */
function build(ms: number): string {
  const js = path.join(dir, `build-${String(n++)}.js`);
  writeFileSync(
    js,
    `export const initSync = () => {};
export class Model {
  static async load() { return new Model(); }
  add_voice() { return 0; }
  sample_rate() { return 24000; }
  start_generation(voice, text) {
    if (voice === undefined) throw new Error("invalid voice index");
    this.left = text.length; this.chunk = true; this.breaks = text.startsWith("break");
    if (text === "never") throw new Error("can't");
  }
  stop_generation() { this.left = 0; }
  next_chunk() { if (!this.chunk) return undefined; this.chunk = false; return 1; }
  async generation_step() {
    if (!this.left) return undefined;
    if (this.breaks && this.left === 1) throw new Error("broke");
    this.left--;
    await new Promise((r) => setTimeout(r, ${String(ms)}));
    return new Float32Array(1920).fill(0.5);
  }
}`,
  );
  return js;
}
const load = (js: string) =>
  KeptPhonon.load({ js, wasm: any, weights: any, tokenizer: any, config: any, voice: any });

let open: KeptPhonon | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
  vi.restoreAllMocks();
});

describe("Phonon kept loaded", () => {
  it("gives a text as it is made: a short piece first, then longer ones", async () => {
    open = await load(build(1));
    const lengths: number[] = [];
    const said = await open?.speak("a".repeat(17), any, (wav) => {
      const { pcm, rate } = readWav(wav);
      expect(rate).toBe(24_000);
      expect(pcm[0]).toBe(16_384);
      lengths.push(pcm.length / 1920);
    });
    expect(said).toBe(true);
    expect(lengths).toEqual([2, 4, 8, 3]);
  });

  it("says one text at a time: another meanwhile is left to the runner", async () => {
    open = await load(build(1));
    const none = vi.fn();
    const first = open?.speak("the first of them", any, () => undefined);
    expect(await open?.speak("the other", any, none)).toBe(false);
    expect(none).not.toHaveBeenCalled();
    expect(await first).toBe(true);
    expect(await open?.speak("then this", any, () => undefined)).toBe(true);
  });

  it("leaves to the runner what it can't start, and fails what it can't finish", async () => {
    open = await load(build(1));
    expect(await open?.speak("never", any, () => undefined)).toBe(false);
    await expect(open?.speak("break off", any, () => undefined)).rejects.toThrow("broke");
    expect(await open?.speak("fine", any, () => undefined)).toBe(true);
  });

  it("isn't kept where it is too slow to play as it is made, or can't load", async () => {
    expect(await load(build(60))).toBeNull();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await load(path.join(dir, "none.js"))).toBeNull();
    expect(warned).toHaveBeenCalledOnce();
  });

  it("closed, it ends what it was saying and says nothing more", async () => {
    const kept = await load(build(5));
    const saying = kept?.speak("a".repeat(100), any, () => undefined).catch(() => "ended");
    await new Promise((r) => setTimeout(r, 60));
    await kept?.close();
    expect(await saying).toBe("ended");
    expect(await kept?.speak("more", any, () => undefined)).toBe(false);
  });
});
