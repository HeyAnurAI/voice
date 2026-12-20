import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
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
  tool("claude", 'echo "$@"');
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
    const first = await run(claude.agent("hi", { signal, model: "haiku", effort: "low" }));
    const id = /--session-id (\S+)/.exec(first)?.[1];
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(first).toContain("--model haiku --effort low");
    const second = await run(claude.agent("again", { signal, model: "opus", effort: "max" }));
    expect(second).toContain(`--resume ${id ?? ""}`);
    expect(second).toContain("--model opus --effort max");
  });

  it("gives its own default for what isn't picked, and never a name a shell would read", async () => {
    const claude = claudeCodeAgent();
    expect(await run(claude.agent("hi", { signal }))).not.toContain("--model");
    const sneaky = await run(
      claude.agent("hi", { signal, model: "haiku; touch /tmp/x", effort: "$(id)" }),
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
    const said = await run(codex.agent("hi", { signal, model: "fast-one", effort: "high" }));
    expect(said).toBe("exec -m fast-one -c model_reasoning_effort=high -");
  });
});
