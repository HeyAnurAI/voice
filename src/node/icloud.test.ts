import { describe, expect, it } from "vitest";
import { inICloud } from "./icloud.ts";

const mac = process.platform === "darwin";
const home = "/Users/p";
const kept = (yes: boolean) => () => Promise.resolve(yes);

describe.runIf(mac)("inICloud", () => {
  it("knows iCloud Drive itself", async () => {
    expect(
      await inICloud(`${home}/Library/Mobile Documents/com~apple~CloudDocs/x`, home, kept(false)),
    ).toBe(true);
  });
  it("asks about Documents and Desktop, and only them", async () => {
    expect(await inICloud(`${home}/Documents/app`, home, kept(true))).toBe(true);
    expect(await inICloud(`${home}/Desktop`, home, kept(false))).toBe(false);
    let asked = false;
    const ask = () => ((asked = true), Promise.resolve(true));
    expect(await inICloud(`${home}/workspace/app`, home, ask)).toBe(false);
    expect(await inICloud(`${home}/Documents-old`, home, ask)).toBe(false);
    expect(asked).toBe(false);
  });
});
