import { describe, expect, it } from "vitest";
import { commandAgent } from "./command.ts";

// Its commands (tr, sleep, sh) are a POSIX shell's: on macOS and Linux only.
const posix = describe.skipIf(process.platform === "win32");

const all = async (stream: AsyncIterable<string>) => {
  let got = "";
  for await (const s of stream) got += s;
  return got;
};

posix("a command as the agent", () => {
  it("gives the line on stdin and says its stdout", async () => {
    const agent = commandAgent("tr a-z A-Z");
    const answer = agent("fold the risks", {
      signal: new AbortController().signal,
      messages: [],
      conversationId: "c",
    });
    expect(await all(answer as AsyncIterable<string>)).toBe("FOLD THE RISKS\n");
  });

  it("stops the run, and what it started, when the answer is stopped", async () => {
    const stop = new AbortController();
    const agent = commandAgent("sleep 5 && echo too late");
    const from = performance.now();
    const answer = agent("anything", {
      signal: stop.signal,
      messages: [],
      conversationId: "c",
    }) as AsyncIterable<string>;
    setTimeout(() => {
      stop.abort();
    }, 100);
    expect(await all(answer)).toBe("");
    expect(performance.now() - from).toBeLessThan(2000);
  });
});

posix("a command that fails", () => {
  it("says why, from what it printed as an error, rather than nothing", async () => {
    const agent = commandAgent(
      "printf '\\033[31mGemini CLI is not running in a trusted directory.\\033[0m\\n' >&2; exit 1",
    );
    const got: unknown[] = [];
    for await (const e of agent("hello", {
      signal: new AbortController().signal,
      messages: [],
      conversationId: "c",
    }) as AsyncIterable<unknown>)
      got.push(e);
    expect(got).toEqual([
      { kind: "error", message: "Gemini CLI is not running in a trusted directory." },
    ]);
  });

  it("says nothing more when it failed after answering, or was stopped", async () => {
    const answered = commandAgent("echo partial; exit 3");
    expect(
      await all(
        answered("x", {
          signal: new AbortController().signal,
          messages: [],
          conversationId: "c",
        }) as AsyncIterable<string>,
      ),
    ).toBe("partial\n");
    const stop = new AbortController();
    const stopped = commandAgent("sleep 5; exit 1");
    setTimeout(() => {
      stop.abort();
    }, 50);
    expect(
      await all(
        stopped("x", {
          signal: stop.signal,
          messages: [],
          conversationId: "c",
        }) as AsyncIterable<string>,
      ),
    ).toBe("");
  });
});
