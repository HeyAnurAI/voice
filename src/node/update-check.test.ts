import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { laterVersion, newer } from "./update-check.ts";

const ci = process.env.CI;
afterEach(() => {
  if (ci === undefined) delete process.env.CI;
  else process.env.CI = ci;
});

describe("telling of a newer version", () => {
  it("compares versions by number, not as text", () => {
    expect(newer("0.4.0", "0.3.1")).toBe(true);
    expect(newer("0.10.0", "0.9.9")).toBe(true);
    expect(newer("0.4.0", "0.4.0")).toBe(false);
    expect(newer("0.3.9", "0.4.0")).toBe(false);
  });

  it("asks the registry at most once a day, from what it kept", async () => {
    delete process.env.CI;
    const dir = mkdtempSync(path.join(tmpdir(), "voice-update-"));
    writeFileSync(
      path.join(dir, ".update-check.json"),
      JSON.stringify({ at: Date.now(), latest: "9.0.0" }),
    );
    expect(await laterVersion("@heyanurai/voice", "0.4.0", dir, 1)).toBe("9.0.0");
    expect(await laterVersion("@heyanurai/voice", "9.0.0", dir, 1)).toBeNull();
  });

  it("says nothing in CI", async () => {
    process.env.CI = "1";
    const dir = mkdtempSync(path.join(tmpdir(), "voice-update-"));
    writeFileSync(
      path.join(dir, ".update-check.json"),
      JSON.stringify({ at: Date.now(), latest: "9.0.0" }),
    );
    expect(await laterVersion("@heyanurai/voice", "0.4.0", dir, 1)).toBeNull();
  });
});
