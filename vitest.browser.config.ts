import { existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import { VoiceEngine, defaultVoiceDir } from "./src/node/engine.ts";
import { moonshine } from "./src/node/models/moonshine.ts";
import { parakeet } from "./src/node/models/parakeet.ts";
import { silero } from "./src/node/models/silero.ts";
import { smartTurn } from "./src/node/models/smart-turn.ts";
import { voiceCommands } from "./src/node/testing.ts";
import { wavOf } from "./src/node/wavs.ts";

/**
 * The real models, for the testing kit's own test, where they are already on this computer
 * (VOICE_DIR, or the shared folder): never fetched for a test, so CI goes without. Smart Turn
 * where it is there too, as `npx voice` has it.
 */
const dir = process.env.VOICE_DIR ?? defaultVoiceDir();
const here = (name: string) => existsSync(path.join(dir, name));
const models = here("moonshine-base") && here("silero-vad");
const engine = new VoiceEngine({
  dir,
  hear: moonshine(),
  ...(here("parakeet-tdt-0.6b-v3") ? { hearTurn: parakeet() } : {}),
  detect: silero(),
  ...(here("smart-turn") ? { endTurn: smartTurn() } : {}),
  // Replies as a moment of silence: what is said back isn't under test, and needs no model.
  speak: {
    name: "quiet",
    ready: () => Promise.resolve(),
    speak: (_text, { piece }) => {
      piece(wavOf(new Int16Array(4000), 16_000));
      return Promise.resolve();
    },
  },
  app: "voice-tests",
});

/** A second of silence at 16 kHz, as the fake microphone: nothing it hears starts a turn. */
function silence(): string {
  const samples = 16_000;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16_000, 24);
  wav.writeUInt32LE(32_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  const file = path.join(tmpdir(), "voice-test-silence.wav");
  writeFileSync(file, wav);
  return file;
}

// Conversations in headless Chromium, with a fake microphone and sound that plays unasked.
// Local only, not in CI: pnpm --filter @heyanurai/voice test:browser.
export default defineConfig({
  test: {
    include: ["src/**/*.browser.test.ts"],
    provide: { models },
    browser: {
      commands: voiceCommands(engine),
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: {
          // In CI, the Chrome the machine already has: downloading Chromium took Windows 3.5 min.
          ...(process.env.CI ? { channel: "chrome" } : {}),
          args: [
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            `--use-file-for-fake-audio-capture=${silence()}`,
            "--autoplay-policy=no-user-gesture-required",
          ],
        },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});
