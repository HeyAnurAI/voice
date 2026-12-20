import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claudeCodeAgent, codexAgent } from "./agents.ts";

/** Fake claude and codex first on the PATH: each prints the arguments it was given. */
const bin = mkdtempSync(path.join(tmpdir(), "voice-bin-"));
const was = process.env.PATH;
const CATALOG = JSON.stringify({
  models: [
    {
      slug: "fast-one",
      display_name: "Fast One",
      visibility: "list",
      supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }],
    },
    { slug: "hidden-one", visibility: "hide", supported_reasoning_levels: [] },
  ],
});
beforeAll(() => {
  const tool = (name: string, body: string) => {
    writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  };
  // Echoes its arguments; with VOICE_TEST_LOG set, logs each run's start and end, sleeps
  // VOICE_TEST_SLEEP, and answers --resume as Claude does for a session never made.
  tool(
    "claude",
    [
      'if [ -n "$VOICE_TEST_LOG" ]; then echo "start $*" >> "$VOICE_TEST_LOG"; fi',
      'case "$*" in *--resume*) if [ -n "$VOICE_TEST_NOSESSION" ]; then echo "Error: No conversation found with session ID x" >&2; exit 1; fi;; esac',
      'sleep "${VOICE_TEST_SLEEP:-0}"',
      'echo "$@"',
      'if [ -n "$VOICE_TEST_LOG" ]; then echo "end" >> "$VOICE_TEST_LOG"; fi',
    ].join("\n"),
  );
  tool("codex", `if [ "$1" = debug ]; then echo '${CATALOG}'; else echo "$@"; fi`);
  process.env.PATH = `${bin}${path.delimiter}${was ?? ""}`;
});
afterAll(() => {
  process.env.PATH = was;
});

const run = async (answer: unknown) => {
  let got = "";
  for await (const s of answer as AsyncIterable<string>) got += s;
  return got.trim();
};
const signal = new AbortController().signal;

describe("Claude Code as the agent", () => {
  it("starts one session, goes on in it, on the model and effort picked", async () => {
    const claude = claudeCodeAgent();
    expect(claude.defaults).toEqual({ model: "haiku", effort: "low" });
    const first = await run(
      claude.agent("hi", {
        signal,
        messages: [],
        conversationId: "c",
        model: "haiku",
        effort: "low",
      }),
    );
    const id = /--session-id (\S+)/.exec(first)?.[1];
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(first).toContain("--model haiku --effort low");
    const second = await run(
      claude.agent("again", {
        signal,
        messages: [],
        conversationId: "c",
        model: "opus",
        effort: "max",
      }),
    );
    expect(second).toContain(`--resume ${id ?? ""}`);
    expect(second).toContain("--model opus --effort max");
  });

  it("gives its own default for what isn't picked, and never a name a shell would read", async () => {
    const claude = claudeCodeAgent();
    expect(
      await run(claude.agent("hi", { signal, messages: [], conversationId: "c" })),
    ).not.toContain("--model");
    const sneaky = await run(
      claude.agent("hi", {
        signal,
        messages: [],
        conversationId: "c",
        model: "haiku; touch /tmp/x",
        effort: "$(id)",
      }),
    );
    expect(sneaky).not.toContain("--model");
    expect(sneaky).not.toContain("--effort");
  });
});

describe("Codex as the agent", () => {
  it("offers the models its catalog lists, each with its efforts, the first at low", async () => {
    const codex = await codexAgent();
    expect(codex.models).toEqual([
      { name: "fast-one", label: "Fast One", efforts: ["low", "high"] },
    ]);
    expect(codex.defaults).toEqual({ model: "fast-one", effort: "low" });
    const said = await run(
      codex.agent("hi", {
        signal,
        messages: [],
        conversationId: "c",
        model: "fast-one",
        effort: "high",
      }),
    );
    expect(said).toBe("exec -m fast-one -c model_reasoning_effort=high -");
  });
});

describe("Claude Code's session over a conversation", () => {
  const log = path.join(bin, "runs.log");
  const runs = () =>
    readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((l) => (l.startsWith("start") ? (l.includes("--resume") ? "resume" : "new") : l));
  afterAll(() => {
    delete process.env.VOICE_TEST_LOG;
    delete process.env.VOICE_TEST_SLEEP;
    delete process.env.VOICE_TEST_NOSESSION;
  });

  it("goes on in the session after a first answer that was stopped", async () => {
    writeFileSync(log, "");
    process.env.VOICE_TEST_LOG = log;
    process.env.VOICE_TEST_SLEEP = "2";
    const claude = claudeCodeAgent();
    const stop = new AbortController();
    setTimeout(() => {
      stop.abort();
    }, 200);
    await run(claude.agent("first", { signal: stop.signal, messages: [], conversationId: "c" }));
    process.env.VOICE_TEST_SLEEP = "0";
    const said = await run(claude.agent("second", { signal, messages: [], conversationId: "c" }));
    expect(said).toContain("--resume");
  });

  it("begins the session after all when the stopped first answer never made it", async () => {
    writeFileSync(log, "");
    process.env.VOICE_TEST_LOG = log;
    process.env.VOICE_TEST_SLEEP = "2";
    const claude = claudeCodeAgent();
    const stop = new AbortController();
    setTimeout(() => {
      stop.abort();
    }, 200);
    await run(claude.agent("first", { signal: stop.signal, messages: [], conversationId: "c" }));
    process.env.VOICE_TEST_SLEEP = "0";
    process.env.VOICE_TEST_NOSESSION = "1";
    const said = await run(claude.agent("second", { signal, messages: [], conversationId: "c" }));
    delete process.env.VOICE_TEST_NOSESSION;
    expect(said).toContain("--session-id");
    expect(said).not.toContain("couldn't answer");
  });

  it("runs one turn at a time: the second waits for the first to end", async () => {
    writeFileSync(log, "");
    process.env.VOICE_TEST_LOG = log;
    process.env.VOICE_TEST_SLEEP = "0.4";
    const claude = claudeCodeAgent();
    await Promise.all([
      run(claude.agent("one", { signal, messages: [], conversationId: "c" })),
      run(claude.agent("two", { signal, messages: [], conversationId: "c" })),
    ]);
    expect(runs()).toEqual(["new", "end", "resume", "end"]);
  });
});
