import { chmod, mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { preferApple } from "./apple.ts";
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
  }) satisfies HearingPart;

describe.runIf(process.platform === "darwin")("hearing with macOS where it can", () => {
  it("hears with Apple's, never fetches Moonshine, and removes a copy from before", async () => {
    const voice = await mkdtemp(path.join(tmpdir(), "voice-"));
    await mkdir(path.join(voice, "moonshine-base"));
    const fallback = moonshine();
    const part = preferApple(await fake(true), fallback, "moonshine-base");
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
    const part = preferApple(await fake(false), fallback, "moonshine-base");
    await part.ready({ dir: voice, fetching: () => undefined });
    expect(fallback.ready).toHaveBeenCalledOnce();
    expect(part.name).toBe("moonshine-base");
    expect(await part.hear(new Float32Array(16_000), { dir: voice })).toBe("zo");
  });
});

describe("hearing without the program (Windows)", () => {
  it("is Moonshine", async () => {
    const fallback = moonshine();
    const part = preferApple(null, fallback, "moonshine-base");
    await part.ready({
      dir: await mkdtemp(path.join(tmpdir(), "voice-")),
      fetching: () => undefined,
    });
    expect(fallback.ready).toHaveBeenCalledOnce();
    expect(part.name).toBe("moonshine-base");
  });
});
