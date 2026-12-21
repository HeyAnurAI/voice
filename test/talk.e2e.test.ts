/**
 * The built package end to end: `serve` from dist/, its talk page in Chromium with a fake
 * microphone, a line typed, the agent's answer said and shown. Run by `pnpm test:e2e`.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// The built package, as npm gives it.
import { serve, VoiceEngine, type VoiceServer } from "../dist/node/index.js";

/** A tenth of a second of silence, as a WAV. */
function quiet(): Uint8Array {
  const samples = 1600;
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
  return wav;
}

const said: string[] = [];
const tunes: string[] = [];
let server: VoiceServer;
let browser: Browser;

beforeAll(async () => {
  server = await serve({
    port: 0,
    engine: new VoiceEngine({
      dir: path.join(mkdtempSync(path.join(tmpdir(), "voice-e2e-")), "voice"),
      hear: { name: "deaf", ready: () => Promise.resolve(), hear: () => Promise.resolve("") },
      speak: {
        name: "quiet",
        label: "Quiet",
        voices: [{ name: "Harper", about: "American, confident" }, { name: "Maeve" }],
        // A moment getting ready, as Phonon's first word takes: its picker says so, then "here".
        ready: () => new Promise((r) => setTimeout(r, 2000)),
        speak: (text, { piece }) => {
          said.push(text);
          piece(quiet());
          return Promise.resolve();
        },
      },
    }),
    agents: [
      {
        id: "first",
        label: "First",
        about: "the one to begin with",
        models: [
          { name: "quick", label: "Quick", efforts: ["low", "high"] },
          { name: "deep", label: "Deep", efforts: ["max"] },
        ],
        defaults: { model: "quick", effort: "low" },
        agent: async function* (line, turn) {
          tunes.push(`${turn.model ?? ""}/${turn.effort ?? ""}`);
          yield `You said ${line}. `;
          yield "That is all.";
        },
      },
      { id: "second", label: "Second", agent: () => "Second here." },
    ],
  });
  browser = await chromium.launch({
    // In CI, the Chrome the machine already has (vitest.browser.config.ts).
    ...(process.env.CI ? { channel: "chrome" } : {}),
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
});

afterAll(async () => {
  await browser.close();
  await server.close();
});

describe("the talk page", () => {
  it("answers through the agent picked, and shows the turns, models, voices and events", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(server.url);
    const icon = await page.request.get(
      `${server.url.slice(0, server.url.indexOf("?"))}lib/logo.svg`,
    );
    expect(icon.status()).toBe(200);
    expect(icon.headers()["content-type"]).toBe("image/svg+xml");
    expect(await page.getAttribute("link[rel=icon]", "href")).toMatch(
      /^\/lib\/logo\.svg\?v=[0-9a-f]{8}$/,
    );
    const ico = await page.request.get(
      `${server.url.slice(0, server.url.indexOf("?"))}favicon.ico`,
    );
    expect([ico.status(), ico.headers()["content-type"]]).toEqual([200, "image/svg+xml"]);
    await page.waitForSelector("#talk:not([disabled])");
    await page.waitForSelector("#agents input[value=first]:checked");
    expect(await page.locator("#model-hear option").allTextContents()).toEqual(["deaf · here"]);
    // A picker in use still says what is true: "loading" becomes "here" while it has focus.
    await page.focus("#model-speak");
    await page.waitForFunction(
      () => document.querySelector("#model-speak option")?.textContent?.endsWith("here"),
      null,
      { timeout: 10_000 },
    );
    // A picker isn't rebuilt each second the page asks: one rebuilt while open stays stuck open.
    await page.evaluate(() => {
      (window as unknown as { kept: Element | null }).kept =
        document.querySelector("#model-hear option");
    });
    await page.waitForTimeout(2500);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { kept: Element | null }).kept ===
          document.querySelector("#model-hear option"),
      ),
    ).toBe(true);
    expect(await page.locator("#model-detect option").allTextContents()).toContain(
      "Loudness only · nothing to download",
    );
    expect(await page.locator("#voice option").allTextContents()).toEqual([
      "Harper · American, confident",
      "Maeve",
    ]);

    // Settings runs the full height, beside the events.
    const settings = await page.locator("#settings").boundingBox();
    const events = await page.locator("footer").boundingBox();
    expect((settings?.y ?? 0) + (settings?.height ?? 0)).toBeGreaterThanOrEqual(
      (events?.y ?? 0) + (events?.height ?? 0) - 1,
    );
    expect(await page.locator("#agentModel option").allTextContents()).toEqual([
      "Its own default",
      "Quick",
      "Deep",
    ]);
    expect(await page.inputValue("#agentEffort")).toBe("low");
    await page.selectOption("#agentEffort", "high");
    await page.waitForFunction(
      () => (document.querySelector("#agentEffort") as HTMLSelectElement).value === "high",
    );

    await page.fill("#type", "launch plan");
    await page.press("#type", "Enter");
    await page.waitForFunction(
      () =>
        document.querySelector(".msg.agent .text")?.textContent ===
        "You said launch plan. That is all.",
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForFunction(() => document.querySelector("#phase")?.textContent === "Listening");
    expect(await page.locator(".msg.user .text").first().textContent()).toBe("launch plan");
    expect(said).toEqual(expect.arrayContaining(["You said launch plan.", "That is all."]));
    expect(await page.locator("#events em").allTextContents()).toEqual(
      expect.arrayContaining(["heard", "asked", "words", "speaking"]),
    );

    expect(tunes).toEqual(["quick/high"]);
    await page.click("#agents input[value=second]");
    await page.waitForSelector("#agents input[value=second]:checked");
    await page.waitForSelector("#tune", { state: "hidden" });
    await page.fill("#type", "again");
    await page.press("#type", "Enter");
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".msg.agent .text")].some(
        (t) => t.textContent === "Second here.",
      ),
    );

    await page.click("#tabMetrics");
    expect(await page.locator("#metrics tbody tr").count()).toBe(2);
    await page.click("#talk");
    expect(await page.textContent("#talk")).toBe("Talk");
    expect(errors).toEqual([]);
    await page.click("#tabTalk");
    await page.screenshot({ path: path.join(tmpdir(), "voice-console.png") });
  });
});
