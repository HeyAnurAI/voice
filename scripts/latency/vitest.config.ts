/**
 * How long a fully local voice takes on this computer: recorded lines said to a real
 * conversation (the testing kit), heard and spoken by the default setup's models, answered by a
 * model in Ollama. Local only, never in CI: it needs the models and Ollama.
 *
 *   VOICE_DIR=<models> VOICE_LINES=<folder of WAVs> [OLLAMA_MODEL=qwen3:4b-instruct] \
 *     npx vitest run --config scripts/latency/vitest.config.ts
 *
 * Writes latency.json (every turn, each stage) beside where it runs, and prints the table.
 * OLLAMA_MODEL=none answers with a fixed sentence at once instead, with no Ollama: the speech
 * path alone, to set beside what a recording of the same lines says (heard.ts).
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import { VoiceEngine, defaultVoiceDir } from "../../src/node/engine.ts";
import { partsFor } from "../../src/node/setups.ts";
import { voiceCommands } from "../../src/node/testing.ts";

const dir = process.env.VOICE_DIR ?? defaultVoiceDir();
const lines = process.env.VOICE_LINES ?? "";
const engine = new VoiceEngine({ dir, ...partsFor("recommended"), app: "voice-latency" });

export default defineConfig({
  test: {
    root: path.resolve(import.meta.dirname, "../.."),
    include: ["scripts/latency/latency.browser.test.ts"],
    provide: {
      model: process.env.OLLAMA_MODEL ?? "qwen3:4b-instruct",
      lines: readdirSync(lines)
        .filter((f) => /^w\d+\.wav$/.test(f) || (!/^p\d+/.test(f) && f.endsWith(".wav")))
        .sort(),
    },
    testTimeout: 30 * 60_000,
    browser: {
      commands: {
        ...voiceCommands(engine),
        /** A recording's bytes, as base64. */
        line: (_context: unknown, name: string) =>
          readFileSync(path.join(lines, path.basename(name))).toString("base64"),
        /** Every turn, kept for the table, and the lines with no reply to time (commands). */
        keep: (_context: unknown, run: unknown) => {
          writeFileSync("latency.json", JSON.stringify(run, null, 1));
        },
      },
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: {
          // With CI set, the Chrome this machine already has, as the browser tests do.
          ...(process.env.CI ? { channel: "chrome" } : {}),
          args: [
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            "--autoplay-policy=no-user-gesture-required",
          ],
        },
      }),
      instances: [{ browser: "chromium" }],
    },
  },
});
