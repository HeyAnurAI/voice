import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { appleSpeech } from "./apple.ts";
import { firstOf } from "../first-of.ts";
import type { HearingPart } from "../parts.ts";

/** A stand-in for the apple-hear program: ready or not, and hearing every sound as `heard`. */
async function fake(ready: boolean, heard = "zoom in") {
  const dir = await mkdtemp(path.join(tmpdir(), "anur-hear-"));
  const program = path.join(dir, "anur-hear");
  await writeFile(
    program,
    `#!/usr/bin/env node
if (process.argv[2] === "--ready") process.exit(${ready ? "0" : "1"});
require("node:readline").createInterface({ input: process.stdin }).on("line", (l) => {
  const { id } = JSON.parse(l);
  console.log(JSON.stringify({ id, text: ${JSON.stringify(heard)} }));
});
`,
  );
  await chmod(program, 0o755);
  return program;
}

const moonshine = () =>
  ({
    name: "moonshine-base",
    ready: vi.fn(() => Promise.resolve()),
    hear: vi.fn(() => Promise.resolve("zo")),
    remove: async ({ dir }: { dir: string }) => {
      await rm(path.join(dir, "moonshine-base"), { recursive: true, force: true });
    },
  }) satisfies HearingPart;

describe.runIf(process.platform === "darwin")("hearing with macOS where it can", () => {
  it("hears with Apple's, never fetches Moonshine, and removes a copy from before", async () => {
    const voice = await mkdtemp(path.join(tmpdir(), "voice-"));
    await mkdir(path.join(voice, "moonshine-base"));
    const fallback = moonshine();
    const part = firstOf([appleSpeech({ program: await fake(true) }), fallback]);
    await part.ready({ dir: voice, fetching: () => undefined });
    expect(fallback.ready).not.toHaveBeenCalled();
    expect(await readdir(voice)).toEqual([]);
    expect(part.name).toBe("apple-speech");
    const caption = vi.fn();
    expect(await part.hear(new Float32Array(16_000), { dir: voice, soFar: caption })).toBe(
      "zoom in",
    );
    expect(caption).toHaveBeenCalledWith("zoom in");
  });

  it("fetches and hears with Moonshine where macOS can't hear (older than 26)", async () => {
    const voice = await mkdtemp(path.join(tmpdir(), "voice-"));
    const fallback = moonshine();
    const part = firstOf([appleSpeech({ program: await fake(false) }), fallback]);
    await part.ready({ dir: voice, fetching: () => undefined });
    expect(fallback.ready).toHaveBeenCalledOnce();
    expect(part.name).toBe("moonshine-base");
    expect(await part.hear(new Float32Array(16_000), { dir: voice })).toBe("zo");
  });
});

describe("the first part that gets ready", () => {
  it("is the next one where the one before can't run here, and stops when told to", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "voice-"));
    const cannot: HearingPart = {
      name: "cannot",
      ready: () => Promise.reject(new Error("not on this computer")),
      hear: () => Promise.resolve(""),
    };
    const fallback = moonshine();
    const part = firstOf([cannot, fallback]);
    await part.ready({ dir, fetching: () => undefined });
    expect(fallback.ready).toHaveBeenCalledOnce();
    expect(part.name).toBe("moonshine-base");

    const stop = new AbortController();
    stop.abort();
    const stopped = moonshine();
    const never = firstOf([
      { ...cannot, ready: () => Promise.reject(new Error("stopped")) },
      stopped,
    ]);
    await expect(
      never.ready({ dir, fetching: () => undefined, signal: stop.signal }),
    ).rejects.toThrow("stopped");
    expect(stopped.ready).not.toHaveBeenCalled();
  });
});
