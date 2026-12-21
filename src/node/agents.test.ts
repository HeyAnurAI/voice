import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claudeCodeAgent, codexAgent, installedAgents } from "./agents.ts";

// The tools stood in for here are sh scripts: on macOS and Linux only.
const posix = describe.skipIf(process.platform === "win32");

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
      'if [ -n "$VOICE_TEST_LOG" ]; then echo "start $$ $*" >> "$VOICE_TEST_LOG"; fi',
      'case "$*" in *--resume*) if [ -n "$VOICE_TEST_NOSESSION" ]; then echo "Error: No conversation found with session ID x" >&2; exit 1; fi;; esac',
      // VOICE_TEST_STREAM: waits for its line, answers as Claude's events, then takes a while to end.
      'if [ -n "$VOICE_TEST_STREAM" ]; then read line',
      `echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"One. "}}}'`,
      `echo '{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"tool_use","name":"Bash"}}}'`,
      `echo '{"type":"stream_event","parent_tool_use_id":"t","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"A helper."}}}'`,
      `echo '{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Two."}}}'`,
      'echo "{\\"type\\":\\"result\\",\\"result\\":\\"pid $$ $*\\",\\"session_id\\":\\"${VOICE_TEST_OWNID:-}\\"}"',
      'sleep "${VOICE_TEST_SLEEP:-0}"; echo "end $$" >> "$VOICE_TEST_LOG"; exit 0; fi',
      'sleep "${VOICE_TEST_SLEEP:-0}"',
      'echo "$@"',
      'if [ -n "$VOICE_TEST_LOG" ]; then echo "end" >> "$VOICE_TEST_LOG"; fi',
    ].join("\n"),
  );
  // Codex and Gemini as their JSON events: the arguments said back, in a thread or session of
  // their own naming; with VOICE_TEST_GONE, a conversation asked for isn't there.
  tool(
    "codex",
    [
      `if [ "$1" = debug ]; then echo '${CATALOG}'; exit 0; fi`,
      'if [ "$2" = resume ] && [ -n "$VOICE_TEST_GONE" ]; then echo "Error: thread/resume failed: no rollout found for thread id $3" >&2; exit 1; fi',
      `echo '{"type":"thread.started","thread_id":"codex-thread-1"}'`,
      `echo '{"type":"item.started","item":{"type":"command_execution"}}'`,
      'printf \'{"type":"item.completed","item":{"type":"agent_message","text":"%s"}}\\n\' "$*"',
      `echo '{"type":"turn.completed"}'`,
    ].join("\n"),
  );
  tool(
    "gemini",
    [
      'case "$*" in *--resume*) if [ -n "$VOICE_TEST_GONE" ]; then echo "Invalid session identifier" >&2; exit 1; fi;; esac',
      `echo '{"type":"init","session_id":"gemini-session-1"}'`,
      'printf \'{"type":"message","role":"assistant","content":"%s","delta":true}\\n\' "$(echo "$*" | sed "s/.*-o/-o/")"',
      `echo '{"type":"result","status":"success"}'`,
    ].join("\n"),
  );
  process.env.PATH = `${bin}${path.delimiter}${was ?? ""}`;
});
afterAll(() => {
  process.env.PATH = was;
});

const run = async (answer: unknown) => {
  let got = "";
  for await (const s of answer as AsyncIterable<string | { kind: string; text?: string }>)
    got += typeof s === "string" ? s : (s.text ?? "");
  return got.trim();
};
const signal = new AbortController().signal;

posix("Claude Code as the agent", () => {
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

posix("Codex as the agent", () => {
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
    expect(said).toBe("exec --json -m fast-one -c model_reasoning_effort=high -");
  });

  it("goes on in the thread Codex named, and begins again when it's gone", async () => {
    const codex = await codexAgent();
    const turn = { signal, messages: [], conversationId: "c" };
    expect(await run(codex.agent("hi", turn))).toBe("exec --json -");
    expect(await run(codex.agent("again", turn))).toBe("exec resume codex-thread-1 --json -");
    process.env.VOICE_TEST_GONE = "1";
    try {
      expect(await run(codex.agent("and again", turn))).toBe("exec --json -");
    } finally {
      delete process.env.VOICE_TEST_GONE;
    }
    expect(await run(codex.agent("hi", { ...turn, conversationId: "other" }))).toBe(
      "exec --json -",
    );
  });
});

posix("Gemini as the agent", () => {
  it("goes on in the session Gemini named, and begins again when it's gone", async () => {
    const agents = await installedAgents();
    const gemini = agents.find((a) => a.id === "gemini");
    if (!gemini) throw new Error("no gemini");
    const turn = { signal, messages: [], conversationId: "c" };
    expect(await run(gemini.agent("hi", turn))).toBe("-o stream-json");
    expect(await run(gemini.agent("again", turn))).toBe("-o stream-json --resume gemini-session-1");
    process.env.VOICE_TEST_GONE = "1";
    try {
      expect(await run(gemini.agent("and again", turn))).toBe("-o stream-json");
    } finally {
      delete process.env.VOICE_TEST_GONE;
    }
  });
});

posix("Claude Code's session over a conversation", () => {
  const log = path.join(bin, "runs.log");
  const runs = () =>
    readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((l) => (l.startsWith("start") ? (l.includes("--resume") ? "resume" : "new") : l));
  // The runs counted here are the turns' own: none is started ahead.
  afterAll(() => {
    delete process.env.VOICE_TEST_LOG;
    delete process.env.VOICE_TEST_SLEEP;
    delete process.env.VOICE_TEST_NOSESSION;
  });

  it("goes on in the session after a first answer that was stopped", async () => {
    writeFileSync(log, "");
    process.env.VOICE_TEST_LOG = log;
    process.env.VOICE_TEST_SLEEP = "2";
    const claude = claudeCodeAgent({ startAhead: false });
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
    const claude = claudeCodeAgent({ startAhead: false });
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

  it("goes on in the session Claude says it kept", async () => {
    writeFileSync(log, "");
    process.env.VOICE_TEST_LOG = log;
    process.env.VOICE_TEST_SLEEP = "0";
    process.env.VOICE_TEST_STREAM = "1";
    process.env.VOICE_TEST_OWNID = "claude-own-id";
    try {
      const claude = claudeCodeAgent({ startAhead: false });
      const turn = { signal, messages: [], conversationId: "c" };
      await run(claude.agent("first", turn));
      await run(claude.agent("second", turn));
      expect(readFileSync(log, "utf8")).toContain("--resume claude-own-id");
    } finally {
      delete process.env.VOICE_TEST_STREAM;
      delete process.env.VOICE_TEST_OWNID;
    }
  });

  it("keeps its own id when the one Claude gives is no plain name", async () => {
    writeFileSync(log, "");
    process.env.VOICE_TEST_LOG = log;
    process.env.VOICE_TEST_STREAM = "1";
    try {
      for (const id of ["x; echo ran", "--model"]) {
        process.env.VOICE_TEST_OWNID = id;
        const claude = claudeCodeAgent({ startAhead: false });
        const turn = { signal, messages: [], conversationId: "c" };
        await run(claude.agent("first", turn));
        await run(claude.agent("second", turn));
      }
      const resumed = [...readFileSync(log, "utf8").matchAll(/--resume (\S+)/g)].map((r) => r[1]);
      expect(resumed).toHaveLength(2);
      for (const id of resumed) expect(id).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      delete process.env.VOICE_TEST_STREAM;
      delete process.env.VOICE_TEST_OWNID;
    }
  });

  it("runs one turn at a time: the second waits for the first to end", async () => {
    writeFileSync(log, "");
    process.env.VOICE_TEST_LOG = log;
    process.env.VOICE_TEST_SLEEP = "0.4";
    const claude = claudeCodeAgent({ startAhead: false });
    await Promise.all([
      run(claude.agent("one", { signal, messages: [], conversationId: "c" })),
      run(claude.agent("two", { signal, messages: [], conversationId: "c" })),
    ]);
    expect(runs()).toEqual(["new", "end", "resume", "end"]);
  });
});

posix("Claude Code's answer as it is written", () => {
  const log = path.join(bin, "stream.log");
  const starts = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter((l) => l.startsWith("start"));
  const events = async (answer: unknown) => {
    const got: { kind: string; text?: string; label?: string; at: number }[] = [];
    const from = performance.now();
    for await (const e of answer as AsyncIterable<{ kind: string }>)
      got.push({ ...e, at: performance.now() - from });
    return got;
  };
  beforeAll(() => {
    writeFileSync(log, "");
    process.env.VOICE_TEST_LOG = log;
    process.env.VOICE_TEST_STREAM = "1";
  });
  afterAll(() => {
    delete process.env.VOICE_TEST_LOG;
    delete process.env.VOICE_TEST_STREAM;
    delete process.env.VOICE_TEST_SLEEP;
  });

  it("gives its words and steps as events, and its end before the run ends", async () => {
    process.env.VOICE_TEST_SLEEP = "1";
    const claude = claudeCodeAgent({ startAhead: false });
    const got = await events(claude.agent("hi", { signal, messages: [], conversationId: "c" }));
    expect(got.map(({ at: _, ...e }) => e)).toEqual([
      { kind: "text", text: "One. " },
      { kind: "step", label: "Bash" },
      { kind: "text", text: "Two." },
      { kind: "done" },
    ]);
    expect(got.at(-1)?.at).toBeLessThan(800);
    // The next turn still waits for that run to end.
    const from = performance.now();
    await events(claude.agent("again", { signal, messages: [], conversationId: "c" }));
    expect(performance.now() - from).toBeGreaterThan(900);
    expect(readFileSync(log, "utf8").match(/^end/gm)).toHaveLength(2);
  });

  it("starts the next line's run as an answer ends, and gives it the line when it comes", async () => {
    writeFileSync(log, "");
    process.env.VOICE_TEST_SLEEP = "0";
    const claude = claudeCodeAgent();
    const turn = { signal, messages: [], conversationId: "c", model: "haiku" };
    await events(claude.agent("first", turn));
    await expect.poll(() => starts().length).toBe(2);
    const ahead = /^start (\d+) .*--resume/.exec(starts()[1] ?? "")?.[1];
    expect(ahead).toBeTruthy();
    // No line yet, no answer: it waits.
    expect(readFileSync(log, "utf8").match(/^end/gm)).toHaveLength(1);
    const second = await events(claude.agent("second", turn));
    expect(second.at(-1)).toMatchObject({ kind: "done" });
    await expect.poll(() => readFileSync(log, "utf8")).toContain(`end ${ahead ?? ""}`);
    // Another model: the waiting run is stopped, and one on that model answers.
    await expect.poll(() => starts().length).toBe(3);
    const other = await events(claude.agent("third", { ...turn, model: "opus" }));
    expect(other.at(-1)).toMatchObject({ kind: "done" });
    expect(starts().filter((l) => l.includes("--model opus")).length).toBeGreaterThan(0);
    await claude.close?.();
  });

  it("stops the run started ahead when it is closed", async () => {
    // Its own log: a run another test left waiting doesn't write here.
    const own = path.join(bin, "close.log");
    writeFileSync(own, "");
    process.env.VOICE_TEST_LOG = own;
    process.env.VOICE_TEST_SLEEP = "0";
    const claude = claudeCodeAgent();
    await events(claude.agent("first", { signal, messages: [], conversationId: "d" }));
    const begun = () => readFileSync(own, "utf8").match(/^start \d+ .*--resume.*$/gm) ?? [];
    await expect.poll(() => begun().length).toBe(1);
    process.env.VOICE_TEST_LOG = log;
    const ahead = Number(/^start (\d+) /.exec(begun()[0] ?? "")?.[1]);
    const alive = () => {
      try {
        process.kill(ahead, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive()).toBe(true);
    await claude.close?.();
    await expect.poll(alive).toBe(false);
  });
});
