import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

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
    browser: {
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
