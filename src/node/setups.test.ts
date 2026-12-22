import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { whyNoPhononHere } from "./models/phonon.ts";
import { systemVoice } from "./models/system-voice.ts";
import { defaultEngine } from "./server.ts";
import { hasModels, savedSetup, saveSetup, setupLines } from "./setup-prompt.ts";
import { mb } from "../downloads.ts";
import { SETUPS, setupBytes } from "./setups.ts";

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
    const phonon = whyNoPhononHere() ? "system-voice" : "phonon-31m-en";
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
    // The sizes are this computer's: where Phonon can't run, the system voice stands in for it.
    expect(lines[2]).toMatch(
      new RegExp(`^❯ Recommended\\s+${mb(setupBytes("recommended"))} {2}every model;`),
    );
    // Lightest is offered only where it differs from Smaller: not where Phonon can't run.
    const lightest = SETUPS.find((s) => s.setup === "lightest");
    if (lightest?.offered) expect(setupLines(2, "/tmp/voice")[4]).toMatch(/^❯ Lightest/);
    else expect(setupLines(0, "/tmp/voice").join("\n")).not.toContain("Lightest");
  });

  it("ends turns with Smart Turn, and hears with Moonshine unless the app picks Apple", async () => {
    const models = await defaultEngine({ dir: dir() }).models();
    expect(models.endTurn.chosen).toBe("smart-turn-v3");
    expect(models.hear.chosen).toBe("moonshine-base");
    if (process.platform === "darwin") {
      expect(models.hear.options.map((o) => o.name)).toContain("apple-speech");
      // Picked by the app: Apple speech first, Moonshine its fallback where it can't run.
      const apple = await defaultEngine({ dir: dir(), hear: "apple", appleProgram: "/x" }).models();
      expect(apple.hear.options.map((o) => o.name)).not.toContain("apple-speech");
    }
  });

  it("offers services only when their keys are set, and none with cloud: false", async () => {
    const was = process.env.DEEPGRAM_API_KEY;
    process.env.DEEPGRAM_API_KEY = "test";
    try {
      const names = async (cloud?: boolean) =>
        (
          await defaultEngine({ dir: dir(), ...(cloud === undefined ? {} : { cloud }) }).models()
        ).hearTurn.options.map((o) => o.name);
      expect(await names()).toContain("deepgram-hear");
      expect(await names(false)).not.toContain("deepgram-hear");
    } finally {
      if (was === undefined) delete process.env.DEEPGRAM_API_KEY;
      else process.env.DEEPGRAM_API_KEY = was;
    }
  });

  it("remembers the setup picked in a folder", async () => {
    const at = dir();
    expect(await savedSetup(at)).toBeNull();
    await saveSetup(at, "smaller");
    expect(await savedSetup(at)).toBe("smaller");
  });
});

describe.runIf(process.platform === "darwin")("the computer's own voice on a Mac", () => {
  // `say` can take seconds on a shared CI machine, and ready() says a word too.
  it(
    "says text, one starting with '-' too, as a WAV, with nothing to download",
    { timeout: 60_000 },
    async () => {
      const voice = systemVoice();
      expect(voice.bytes).toBe(0);
      await voice.ready({ dir: dir(), fetching: () => undefined });
      expect(voice.voices?.length).toBeGreaterThan(0);
      const pieces: Uint8Array[] = [];
      await voice.speak("-5 degrees outside.", { dir: dir(), piece: (w) => pieces.push(w) });
      const wav = Buffer.from(pieces[0] ?? []);
      expect(wav.subarray(0, 4).toString()).toBe("RIFF");
      expect(wav.length).toBeGreaterThan(20_000);
    },
  );
});

describe("what a first run keeps and shows", () => {
  it("keeps what was picked before when a part is chosen before voice is on", async () => {
    const at = dir();
    const first = defaultEngine({ dir: at, setup: "recommended" });
    await first.choose("hearTurn", null);
    // A new run, as after an upgrade: choosing one role doesn't undo the other's pick.
    const again = defaultEngine({ dir: at, setup: "recommended" });
    await again.choose("detect", "silero-vad");
    expect((await again.models()).hearTurn.chosen).toBeNull();
  });

  it("never draws a line wider than the terminal", () => {
    for (const line of setupLines(
      0,
      "/Users/someone/Library/Application Support/heyanurai-voice",
      false,
      60,
    ))
      expect(line.length).toBeLessThanOrEqual(60);
  });

  it("doesn't count a setup file alone as models already here", async () => {
    const at = dir();
    await saveSetup(at, "smaller");
    expect(await hasModels(at)).toBe(false);
  });

  it("offers the system's own voice by name before it is ready", () => {
    expect(systemVoice().voices?.[0]?.name).toBe("Default");
  });
});
