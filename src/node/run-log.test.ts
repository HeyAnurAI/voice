import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runLog } from "./run-log.ts";

describe("a run's log", () => {
  it("keeps one JSON line for each thing, and removes logs over a week old", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "voice-log-"));
    const old = path.join(dir, "2026-01-01-1.jsonl");
    writeFileSync(old, "{}\n");
    const week = (Date.now() - 8 * 24 * 60 * 60 * 1000) / 1000;
    utimesSync(old, week, week);
    const log = await runLog(dir);
    log.write("asked", { line: "hello" });
    log.write("answered", { ended: "done" });
    await expect.poll(() => readFileSync(log.file, "utf8").trim().split("\n").length).toBe(2);
    const [first] = readFileSync(log.file, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(first).toMatchObject({ what: "asked", line: "hello" });
    expect(readdirSync(dir)).toEqual([path.basename(log.file)]);
  });

  it.skipIf(process.platform === "win32")("can be read only by the person who ran it", async () => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), "voice-log-")), "logs");
    const log = await runLog(dir);
    log.write("asked", { line: "hello" });
    await expect.poll(() => existsSync(log.file)).toBe(true);
    expect(statSync(log.file).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });
});
