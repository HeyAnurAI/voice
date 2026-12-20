import { mkdtempSync } from "node:fs";
import { access, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { HearingPart, SpeakingPart } from "./parts.ts";
import { defaultVoiceDir, VoiceEngine } from "./engine.ts";

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/** A part whose files are one small file, written as a fetch would. */
function part(name: string): HearingPart & SpeakingPart {
  return {
    name,
    ready: async ({ dir }) => {
      await mkdir(path.join(dir, name), { recursive: true });
      await writeFile(path.join(dir, name, "model.onnx"), "x");
    },
    hear: () => Promise.resolve(""),
    speak: () => Promise.resolve(),
  };
}

const voiceIn = (dir: string, who: string) =>
  new VoiceEngine({
    dir,
    hear: part("hear"),
    hearTurn: part("turn"),
    speak: part("speak"),
    app: who,
  });

describe("a voice folder shared by two apps", () => {
  it("keeps the files while another app has voice on, and removes them with the last", async () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "anur-voice-")), "voice");
    const mac = voiceIn(dir, "anur");
    const connect = voiceIn(dir, "connect");
    await mac.setOn(true);
    await mac.fetchBehind();
    await connect.setOn(true);
    await connect.fetchBehind();
    expect(await exists(path.join(dir, "hear", "model.onnx"))).toBe(true);

    await mac.setOn(false);
    expect(await exists(path.join(dir, "hear", "model.onnx"))).toBe(true);
    expect(await connect.wasOn()).toBe(true);
    expect(await mac.wasOn()).toBe(false);

    await connect.setOn(false);
    expect(await exists(path.join(dir, "hear", "model.onnx"))).toBe(false);
  });

  it("finds the files another app fetched, and is ready without fetching", async () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "anur-voice-")), "voice");
    const mac = voiceIn(dir, "anur");
    await mac.setOn(true);
    await mac.fetchBehind();
    let fetched = 0;
    const counting = part("hear");
    const ready = counting.ready;
    counting.ready = async (context) => {
      if (!(await exists(path.join(context.dir, "hear", "model.onnx")))) fetched++;
      await ready(context);
    };
    const connect = new VoiceEngine({
      dir,
      hear: counting,
      hearTurn: part("turn"),
      speak: part("speak"),
      app: "connect",
    });
    await connect.setOn(true);
    await connect.fetchBehind();
    expect(fetched).toBe(0);
    expect(connect.status().hear).toBe("ready");
  });
});

describe("a download's progress", () => {
  it("is what is on disk of what the parts say they fetch", async () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "anur-voice-")), "voice");
    let finish: () => void = () => undefined;
    const big: HearingPart = {
      ...part("hear"),
      bytes: 100,
      ready: async ({ dir: d, fetching }) => {
        fetching();
        await mkdir(path.join(d, "hear"), { recursive: true });
        await writeFile(path.join(d, "hear", "half"), "x".repeat(50));
        await new Promise<void>((done) => (finish = done));
      },
    };
    const engine = new VoiceEngine({
      dir,
      hear: big,
      hearTurn: part("turn"),
      speak: part("speak"),
    });
    await engine.setOn(true);
    await new Promise((r) => setTimeout(r, 20));
    const now = await engine.look();
    expect(now.hear).toBe("getting");
    expect(now.progress).toBeCloseTo(0.5, 1);
    finish();
    await engine.fetchBehind();
    expect((await engine.look()).progress).toBeNull();
  });

  it("is unknown, not a division by nothing, when no part says its size", async () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "anur-voice-")), "voice");
    let finish: () => void = () => undefined;
    const slow: HearingPart = {
      ...part("hear"),
      ready: () => new Promise<void>((done) => (finish = done)),
    };
    const engine = new VoiceEngine({ dir, hear: slow, speak: part("speak") });
    await engine.setOn(true);
    await new Promise((r) => setTimeout(r, 20));
    expect((await engine.look()).progress).toBeNull();
    finish();
  });
});

describe("an engine with one part that hears", () => {
  it("hears the turn with it too, and says the turn is ready when it is", async () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "anur-voice-")), "voice");
    const heard: string[] = [];
    const one: HearingPart = {
      ...part("hear"),
      hear: (_pcm, { dir: at }) => {
        heard.push(at);
        return Promise.resolve("zoom in");
      },
    };
    const engine = new VoiceEngine({ dir, hear: one, speak: part("speak") });
    expect(engine.status().turn).toBe("none");
    await engine.setOn(true);
    await engine.fetchBehind();
    expect(engine.status()).toEqual({ hear: "ready", speak: "ready", turn: "ready" });
    expect(await engine.hear(new Float32Array(16_000), { turn: true })).toBe("zoom in");
    expect(heard).toEqual([dir]);
  });
});

describe("where the models are kept", () => {
  it("is the computer's own place for app data, shared by every app, when none is given", () => {
    const at = defaultVoiceDir();
    expect(path.basename(at)).toBe("heyanurai-voice");
    if (process.platform === "darwin") expect(at).toContain("Application Support");
    const engine = new VoiceEngine({ hear: part("hear"), speak: part("speak") });
    expect(engine.status().hear).toBe("none");
  });
});
