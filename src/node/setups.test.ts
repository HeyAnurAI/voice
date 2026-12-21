import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { systemVoice } from "./models/system-voice.ts";
import { defaultEngine } from "./server.ts";
import { savedSetup, saveSetup, setupLines } from "./setup-prompt.ts";
import { mb } from "../downloads.ts";
import { setupBytes } from "./setups.ts";

const dir = () => path.join(mkdtempSync(path.join(tmpdir(), "voice-setup-")), "voice");

describe("the setups", () => {
  it("starts each with its parts, and offers the rest to change to later", async () => {
    const chosen = async (setup: "recommended" | "smaller" | "lightest") => {
      const models = await defaultEngine({ dir: dir(), setup }).models();
      return {
        hearTurn: models.hearTurn.chosen,
        speak: models.speak.chosen,
        offered: models.hearTurn.options.map((o) => o.name),
      };
    };
    const phonon = process.platform === "linux" ? "system-voice" : "phonon-31m-en";
    expect(await chosen("recommended")).toMatchObject({
      hearTurn: "parakeet-tdt-0.6b-v3",
      speak: phonon,
    });
    expect(await chosen("smaller")).toMatchObject({ hearTurn: null, speak: phonon });
    expect(await chosen("lightest")).toMatchObject({ hearTurn: null, speak: "system-voice" });
    expect((await chosen("lightest")).offered).toContain("parakeet-tdt-0.6b-v3");
  });

  it("says each setup's size, Recommended's the largest and first", () => {
    expect(setupBytes("recommended")).toBeGreaterThan(setupBytes("smaller"));
    expect(setupBytes("smaller")).toBeGreaterThanOrEqual(setupBytes("lightest"));
    const lines = setupLines(0, "/tmp/voice");
    // The sizes are this computer's: on Linux the system voice stands in for Phonon.
    expect(lines[2]).toMatch(
      new RegExp(`^❯ Recommended\\s+${mb(setupBytes("recommended"))} {2}every model`),
    );
    expect(setupLines(2, "/tmp/voice")[4]).toMatch(/^❯ Lightest/);
  });

  it("remembers the setup picked in a folder", async () => {
    const at = dir();
    expect(await savedSetup(at)).toBeNull();
    await saveSetup(at, "smaller");
    expect(await savedSetup(at)).toBe("smaller");
  });
});

describe.runIf(process.platform === "darwin")("the computer's own voice on a Mac", () => {
  it("says text, one starting with '-' too, as a WAV, with nothing to download", async () => {
    const voice = systemVoice();
    expect(voice.bytes).toBe(0);
    await voice.ready({ dir: dir(), fetching: () => undefined });
    expect(voice.voices?.length).toBeGreaterThan(0);
    const pieces: Uint8Array[] = [];
    await voice.speak("-5 degrees outside.", { dir: dir(), piece: (w) => pieces.push(w) });
    const wav = Buffer.from(pieces[0] ?? []);
    expect(wav.subarray(0, 4).toString()).toBe("RIFF");
    expect(wav.length).toBeGreaterThan(20_000);
  });
});
