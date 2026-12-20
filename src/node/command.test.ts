import { describe, expect, it } from "vitest";
import { commandAgent } from "./command.ts";

const all = async (stream: AsyncIterable<string>) => {
  let got = "";
  for await (const s of stream) got += s;
  return got;
};

describe("a command as the agent", () => {
  it("gives the line on stdin and says its stdout", async () => {
    const agent = commandAgent("tr a-z A-Z");
    const answer = agent("fold the risks", { signal: new AbortController().signal });
    expect(await all(answer as AsyncIterable<string>)).toBe("FOLD THE RISKS\n");
  });

  it("stops the run, and what it started, when the answer is stopped", async () => {
    const stop = new AbortController();
    const agent = commandAgent("sleep 5 && echo too late");
    const from = performance.now();
    const answer = agent("anything", { signal: stop.signal }) as AsyncIterable<string>;
    setTimeout(() => {
      stop.abort();
    }, 100);
    expect(await all(answer)).toBe("");
    expect(performance.now() - from).toBeLessThan(2000);
  });
});
