import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  voiceOnly,
  type DetectingPart,
  type EndingPart,
  type HearingPart,
  type SpeakingPart,
} from "./parts.ts";
import { defaultVoiceDir, VoiceEngine } from "./engine.ts";
import { countHere, fetchTo } from "./fetch-to.ts";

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
    remove: async ({ dir }) => {
      await rm(path.join(dir, name), { recursive: true, force: true });
    },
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
    expect((await connect.status()).parts.hear).toBe("ready");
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
    const now = await engine.status();
    expect(now.parts.hear).toBe("getting");
    expect(now.progress).toBeCloseTo(0.5, 1);
    finish();
    await engine.fetchBehind();
    expect((await engine.status()).progress).toBeNull();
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
    expect((await engine.status()).progress).toBeNull();
    finish();
  });
});

describe("hearing only the voice", () => {
  /** A detector that hears a voice in frames 50 to 59 (1.6 s to 1.9 s), whatever it is given. */
  const detector: DetectingPart = {
    name: "detect",
    ready: () => Promise.resolve(),
    listener: () => (pcm) =>
      Promise.resolve(
        Array.from({ length: Math.floor(pcm.length / 512) }, (_, i) =>
          i >= 50 && i < 60 ? 0.9 : 0.02,
        ),
      ),
  };

  it("hears from just before the voice to just after it, not the quiet around it", async () => {
    const given: number[] = [];
    const hearing: HearingPart = {
      ...part("hear"),
      hear: (pcm) => {
        given.push(pcm.length);
        return Promise.resolve("yes");
      },
    };
    const engine = new VoiceEngine({
      dir: path.join(mkdtempSync(path.join(tmpdir(), "anur-voice-")), "voice"),
      hear: hearing,
      speak: part("speak"),
      detect: detector,
    });
    await engine.setOn(true);
    await engine.fetchBehind();
    // Five seconds of sound with a third of a second of voice in it.
    expect(await engine.hear(new Float32Array(80_000), { turn: true })).toBe("yes");
    // The voice, 50 × 512 to 60 × 512 samples, and 150 ms (2,400 samples) either side.
    expect(given).toEqual([60 * 512 + 2400 - (50 * 512 - 2400)]);
  });

  it("keeps the sound whole where the voice reaches its ends, or there is none to go by", () => {
    const pcm = new Float32Array(10 * 512);
    expect(voiceOnly(pcm, [0.9, 0, 0, 0, 0, 0, 0, 0, 0, 0.9]).length).toBe(pcm.length);
    expect(voiceOnly(pcm, []).length).toBe(pcm.length);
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
    expect((await engine.status()).parts.hearTurn).toBe("none");
    await engine.setOn(true);
    await engine.fetchBehind();
    expect((await engine.status()).parts).toEqual({
      hear: "ready",
      hearTurn: "ready",
      speak: "ready",
      detect: "ready",
      endTurn: "ready",
    });
    expect(await engine.hear(new Float32Array(16_000), { turn: true })).toBe("zoom in");
    expect(heard).toEqual([dir]);
  });
});

describe("where the models are kept", () => {
  it("is the computer's own place for app data, shared by every app, when none is given", async () => {
    const at = defaultVoiceDir();
    expect(path.basename(at)).toBe("heyanurai-voice");
    if (process.platform === "darwin") expect(at).toContain("Application Support");
    const engine = new VoiceEngine({ hear: part("hear"), speak: part("speak") });
    expect((await engine.status()).parts.hear).toBe("none");
  });
});

describe("choosing models", () => {
  const dirOf = () => path.join(mkdtempSync(path.join(tmpdir(), "anur-voice-")), "voice");
  const speak = part("speak");

  it("lists each role's parts, switches one, and keeps the choice for the next run", async () => {
    const dir = dirOf();
    const quick = { ...part("quick"), label: "Quick", about: "For captions", bytes: 10 };
    const sure = { ...part("sure"), has: () => Promise.resolve(false) };
    const engine = new VoiceEngine({
      dir,
      hear: quick,
      speak,
      choices: { hear: [sure] },
      app: "a",
    });
    await engine.setOn(true);
    await engine.fetchBehind();
    let models = await engine.models();
    expect(models.hear.chosen).toBe("quick");
    expect(models.hear.options.map((o) => [o.name, o.label, o.here])).toEqual([
      ["quick", "Quick", null],
      ["sure", "sure", false],
    ]);
    expect(models.hearTurn).toMatchObject({ chosen: null, optional: true });
    await engine.choose("hear", "sure");
    await engine.fetchBehind();
    models = await engine.models();
    expect(models.hear).toMatchObject({ chosen: "sure", state: "ready" });

    const again = new VoiceEngine({ dir, hear: quick, speak, choices: { hear: [sure] }, app: "a" });
    await again.setOn(true);
    expect((await again.models()).hear.chosen).toBe("sure");
    const other = new VoiceEngine({ dir, hear: quick, speak, choices: { hear: [sure] }, app: "b" });
    await other.setOn(true);
    expect((await other.models()).hear.chosen).toBe("quick");
  });

  it("refuses a part it doesn't have, and an empty hearing or speaking", async () => {
    const engine = new VoiceEngine({ dir: dirOf(), hear: part("quick"), speak });
    await expect(engine.choose("hear", "whisper")).rejects.toThrow("No part named whisper");
    await expect(engine.choose("hear", null)).rejects.toThrow("can't be left empty");
    await expect(engine.choose("detect", null)).resolves.toBeUndefined();
  });

  it("doesn't call a role ready for a part it was switched away from", async () => {
    let finishSlow: () => void = () => undefined;
    const slow: HearingPart = {
      ...part("slow"),
      ready: ({ fetching }) => {
        fetching();
        return new Promise<void>((done) => (finishSlow = done));
      },
    };
    let failFast: (e: Error) => void = () => undefined;
    const fast: HearingPart = {
      ...part("fast"),
      ready: () => new Promise<void>((_, fail) => (failFast = fail)),
    };
    const engine = new VoiceEngine({ dir: dirOf(), hear: slow, speak, choices: { hear: [fast] } });
    await engine.setOn(true);
    await new Promise((r) => setTimeout(r, 10));
    expect((await engine.status()).parts.hear).toBe("getting");
    await engine.choose("hear", "fast");
    finishSlow();
    await new Promise((r) => setTimeout(r, 10));
    expect((await engine.status()).parts.hear).toBe("none");
    failFast(new Error("offline"));
    await new Promise((r) => setTimeout(r, 10));
    expect((await engine.status()).parts.hear).toBe("none");
  });

  it("gives the speaking part's voices", () => {
    const voiced = { ...part("voiced"), voices: [{ name: "Harper", about: "American" }] };
    const engine = new VoiceEngine({ dir: dirOf(), hear: part("quick"), speak: voiced });
    expect(engine.voices()).toEqual([{ name: "Harper", about: "American" }]);
  });
});

describe("telling whether a turn is over", () => {
  const dirOf = () => path.join(mkdtempSync(path.join(tmpdir(), "anur-voice-")), "voice");
  /** A part that is as sure as the turn it is given is long, and keeps what it was given. */
  const ending = (given: Float32Array[]): EndingPart => ({
    name: "ending",
    ready: () => Promise.resolve(),
    finished: (pcm) => {
      given.push(pcm);
      return Promise.resolve(pcm.length / 16_000);
    },
  });
  const tone = (n: number, v: number) => new Float32Array(n).fill(v);

  it("hears the end of the open microphone as listen was given it, from the turn's start", async () => {
    const given: Float32Array[] = [];
    const engine = new VoiceEngine({
      dir: dirOf(),
      hear: part("hear"),
      speak: part("speak"),
      endTurn: ending(given),
    });
    expect(await engine.finished({ ms: 500 })).toBeNull();
    await engine.setOn(true);
    await engine.fetchBehind();
    await engine.listen(tone(16_000, 0.1), { fresh: true });
    await engine.listen(tone(8_000, 0.2));
    expect(await engine.finished({ ms: 750 })).toBe(0.75);
    expect(given[0]?.[0]).toBeCloseTo(0.1);
    expect(given[0]?.at(-1)).toBeCloseTo(0.2);
    // Asked for more than was heard, it gives what there is; a microphone opened again forgets.
    expect(await engine.finished({ ms: 60_000 })).toBe(1.5);
    await engine.listen(tone(1_600, 0.3), { fresh: true });
    expect(await engine.finished({ ms: 60_000 })).toBe(0.1);
  });

  it("keeps eight seconds of it at most", async () => {
    const given: Float32Array[] = [];
    const engine = new VoiceEngine({
      dir: dirOf(),
      hear: part("hear"),
      speak: part("speak"),
      endTurn: ending(given),
    });
    await engine.setOn(true);
    await engine.fetchBehind();
    for (let i = 0; i < 10; i++) await engine.listen(tone(16_000, i / 10), { fresh: i === 0 });
    expect(await engine.finished({ ms: 60_000 })).toBe(8);
    expect(given[0]?.[0]).toBeCloseTo(0.2);
  });

  it("can't tell without the part, or once it is switched off, and lists it as optional", async () => {
    const engine = new VoiceEngine({
      dir: dirOf(),
      hear: part("hear"),
      speak: part("speak"),
      endTurn: ending([]),
    });
    await engine.setOn(true);
    await engine.fetchBehind();
    await engine.listen(tone(16_000, 0.1), { fresh: true });
    expect((await engine.models()).endTurn).toMatchObject({
      chosen: "ending",
      optional: true,
      state: "ready",
    });
    expect((await engine.status()).parts.endTurn).toBe("ready");
    await engine.choose("endTurn", null);
    expect(await engine.finished({ ms: 500 })).toBeNull();
    expect((await engine.models()).endTurn).toMatchObject({ chosen: null, state: "ready" });
  });
});

describe("switching voice off", () => {
  const dirOf = () => path.join(mkdtempSync(path.join(tmpdir(), "anur-voice-")), "voice");

  it("removes only what the parts fetched, never anything else in the folder", async () => {
    const dir = dirOf();
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "yours.txt"), "not the engine's");
    const { remove: _, ...kept } = part("kept");
    const engine = new VoiceEngine({ dir, hear: part("hear"), speak: kept });
    await engine.setOn(true);
    await engine.fetchBehind();
    await engine.setOn(false);
    expect(await readFile(path.join(dir, "yours.txt"), "utf8")).toBe("not the engine's");
    expect(await exists(path.join(dir, "hear", "model.onnx"))).toBe(false);
    // A part that can't say what it fetched keeps its files.
    expect(await exists(path.join(dir, "kept", "model.onnx"))).toBe(true);
  });

  it("lets go of every part, and drops this run's own note", async () => {
    const dir = dirOf();
    let closed = 0;
    const closing = {
      ...part("hear"),
      close: () => {
        closed++;
        return Promise.resolve();
      },
    };
    const one = new VoiceEngine({ dir, hear: closing, speak: part("speak") });
    const two = new VoiceEngine({ dir, hear: part("hear"), speak: part("speak") });
    await one.setOn(true);
    await one.fetchBehind();
    await two.setOn(true);
    await two.fetchBehind();
    await one.setOn(false);
    expect(closed).toBe(1);
    // Same process, so the same unnamed note: the files go only when that note does. Two
    // processes get a note each, which this can't show in one; the note is per process.
    expect(await exists(path.join(dir, ".on", `run-${String(process.pid)}`))).toBe(false);
  });

  it("stops a part's download when it is switched away from", async () => {
    let aborted = false;
    const slow: HearingPart = {
      ...part("slow"),
      ready: ({ signal, fetching }) =>
        new Promise<void>((_, fail) => {
          fetching();
          signal?.addEventListener("abort", () => {
            aborted = true;
            fail(new Error("stopped"));
          });
        }),
    };
    const engine = new VoiceEngine({
      dir: dirOf(),
      hear: slow,
      speak: part("speak"),
      choices: { hear: [part("quick")] },
    });
    await engine.setOn(true);
    await new Promise((r) => setTimeout(r, 10));
    await engine.choose("hear", "quick");
    await new Promise((r) => setTimeout(r, 10));
    expect(aborted).toBe(true);
  });
});

describe("each model's download, as it comes", () => {
  it("tells each part's bytes as they come, then that it is here; and why one failed", async () => {
    // A file sent in two halves, the second held until the test lets it go.
    let send: () => void = () => undefined;
    const held = new Promise<void>((r) => (send = r));
    const server = createServer((req, res) => {
      if (req.url === "/missing") {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-length": "2000" });
      res.write(Buffer.alloc(1000, 1));
      void held.then(() => res.end(Buffer.alloc(1000, 1)));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const at = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    const fetching = (name: string, url: string): HearingPart & SpeakingPart => ({
      ...part(name),
      label: `${name} model`,
      bytes: 2000,
      ready: async ({ dir, fetching: told, signal }) => {
        told();
        await fetchTo(url, path.join(dir, name, "model.onnx"), undefined, signal);
      },
    });
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "voice-progress-")), "voice");
    const engine = new VoiceEngine({
      dir,
      hear: fetching("hear", `${at}/model`),
      speak: fetching("speak", `${at}/missing`),
    });
    try {
      await engine.setOn(true);
      const of = async (role: string) =>
        (await engine.status()).downloads.find((d) => d.role === role);
      await expect.poll(async () => (await of("hear"))?.got).toBe(1000);
      expect(await of("hear")).toMatchObject({
        label: "hear model",
        state: "getting",
        total: 2000,
      });
      await expect.poll(async () => (await of("speak"))?.state).toBe("failed");
      expect((await of("speak"))?.error).toContain("404");
      send();
      await expect.poll(async () => (await of("hear"))?.state).toBe("here");
      expect(await of("hear")).toMatchObject({ got: 2000, total: 2000 });
      expect((await engine.status()).dir).toBe(dir);
    } finally {
      send();
      await engine.close();
      server.close();
    }
  });
});

describe("a download that can't happen, or failed", () => {
  it("says a part that can't run here is unavailable, and never waits on it", async () => {
    const cannot: SpeakingPart = {
      name: "phonon",
      label: "Phonon 31M",
      bytes: 1000,
      ready: () =>
        Promise.reject(Object.assign(new Error("No runner for linux."), { permanent: true })),
      speak: () => Promise.resolve(),
    };
    const failing: HearingPart & SpeakingPart = {
      ...part("hear"),
      bytes: 1000,
      ready: () => Promise.reject(new Error("fetch failed", { cause: new Error("ENOTFOUND hub") })),
    };
    const engine = new VoiceEngine({
      dir: path.join(mkdtempSync(path.join(tmpdir(), "voice-un-")), "voice"),
      hear: failing,
      speak: cannot,
    });
    try {
      await engine.setOn(true);
      await expect
        .poll(async () => (await engine.status()).downloads.map((d) => d.state))
        .toEqual(["failed", "unavailable"]);
      const [hear, speak] = (await engine.status()).downloads;
      expect(speak).toMatchObject({ state: "unavailable", error: "No runner for linux." });
      expect(speak?.retrying).toBeUndefined();
      // The cause is kept: "fetch failed" alone doesn't say the network is down.
      expect(hear).toMatchObject({
        state: "failed",
        error: "fetch failed: ENOTFOUND hub",
        retrying: true,
      });
    } finally {
      await engine.close();
    }
  });

  it("counts a part's files already here, so its bar starts where it is", async () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "voice-here-")), "voice");
    await mkdir(path.join(dir, "half"), { recursive: true });
    await writeFile(path.join(dir, "half", "one.onnx"), Buffer.alloc(600));
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    const half: HearingPart & SpeakingPart = {
      ...part("half"),
      label: "Half here",
      bytes: 1000,
      ready: async ({ dir: at, fetching }) => {
        await countHere(path.join(at, "half", "one.onnx"));
        fetching();
        await held;
      },
    };
    const engine = new VoiceEngine({ dir, hear: half, speak: part("speak") });
    try {
      await engine.setOn(true);
      await expect.poll(async () => (await engine.status()).downloads[0]?.got).toBe(600);
    } finally {
      release();
      await engine.close();
    }
  });
});
