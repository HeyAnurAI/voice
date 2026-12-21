import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SpeakingPart } from "./parts.ts";
import { makeWavs, readWav, wavOf } from "./wavs.ts";

/** A voice that says every piece as a quarter second of tone at 24 kHz, and keeps what it said. */
function toneVoice(said: string[]): SpeakingPart {
  return {
    name: "tone",
    ready: () => Promise.resolve(),
    speak: (text, { piece }) => {
      said.push(text);
      const pcm = Int16Array.from({ length: 6000 }, (_, i) => Math.round(8000 * Math.sin(i / 5)));
      piece(wavOf(pcm, 24_000));
      return Promise.resolve();
    },
  };
}

describe("making WAVs to test with", () => {
  it("says each line to a WAV named after it, a pause where it has '…'", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "voice-wavs-"));
    const said: string[] = [];
    const files = await makeWavs({
      lines: ["What are the risks here?", "Tell me more about … the waitlist email.", "Stop."],
      out,
      by: { part: toneVoice(said) },
      pauseMs: 1000,
    });
    expect(files.map((f) => path.basename(f))).toEqual([
      "what-are-the-risks-here.wav",
      "tell-me-more-about-the-waitlist-email.wav",
      "stop.wav",
    ]);
    expect(said).toEqual([
      "What are the risks here?",
      "Tell me more about",
      "the waitlist email.",
      "Stop.",
    ]);
    const paused = readWav(new Uint8Array(await readFile(files[1] ?? "")));
    expect(paused.rate).toBe(24_000);
    // Two quarter seconds of voice, a second of silence between them.
    expect(paused.pcm.length).toBe(6000 + 24_000 + 6000);
    expect(paused.pcm.slice(6000, 30_000).every((v) => v === 0)).toBe(true);
  });

  it("names a line said twice apart, and needs a key for ElevenLabs", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "voice-wavs-"));
    const files = await makeWavs({ lines: ["Stop.", "stop"], out, by: { part: toneVoice([]) } });
    expect(files.map((f) => path.basename(f))).toEqual(["stop.wav", "stop-2.wav"]);
    const key = process.env.ELEVENLABS_API_KEY;
    delete process.env.ELEVENLABS_API_KEY;
    try {
      await expect(
        makeWavs({ lines: ["Stop."], out, by: { elevenLabs: { voice: "x" } } }),
      ).rejects.toThrow("needs a key");
    } finally {
      if (key) process.env.ELEVENLABS_API_KEY = key;
    }
  });

  it("reads a line of many spaces at once", async () => {
    const out = mkdtempSync(path.join(tmpdir(), "voice-wavs-"));
    const said: string[] = [];
    const from = Date.now();
    await makeWavs({
      lines: [`a${" ".repeat(200_000)}b ... c`],
      out,
      by: { part: toneVoice(said) },
      pauseMs: 10,
    });
    expect(Date.now() - from).toBeLessThan(2000);
    expect(said).toHaveLength(2);
  });
});
