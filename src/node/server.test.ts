import { mkdtempSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Agent } from "../types.ts";
import { VoiceEngine } from "./engine.ts";
import type { HearingPart, SpeakingPart } from "./parts.ts";
import { serve, type VoiceServer } from "./server.ts";

const hearing: HearingPart = {
  name: "fake-hear",
  ready: () => Promise.resolve(),
  hear: () => Promise.resolve("zoom in"),
};
const speaking: SpeakingPart = {
  name: "fake-speak",
  ready: () => Promise.resolve(),
  speak: (_text, { piece }) => {
    piece(new TextEncoder().encode("RIFF"));
    return Promise.resolve();
  },
};
const engine = () =>
  new VoiceEngine({
    dir: path.join(mkdtempSync(path.join(tmpdir(), "voice-server-")), "voice"),
    hear: hearing,
    speak: speaking,
  });

let open: VoiceServer | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
});
/** Where the server is, without its key. */
const base = (s: VoiceServer) => s.url.slice(0, s.url.indexOf("?"));
const start = async (agent?: Agent) => {
  open = await serve({ engine: engine(), port: 0, ...(agent ? { agent } : {}) });
  return base(open);
};
/** A call with this run's key, as the page's cookie gives it; `key: ""` sends none. */
const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(open && headers["x-voice-key"] === undefined ? { "x-voice-key": open.key } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });
/** A request with a Host header of its own, which fetch won't send. */
const raw = (url: string, at: string, host: string) =>
  new Promise<number>((resolve) => {
    const u = new URL(url);
    request({ host: "127.0.0.1", port: u.port, path: at, headers: { host } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    }).end();
  });
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
};

describe("the server", () => {
  it("gives the talk page and the engine's calls", async () => {
    const url = await start();
    // The printed address: its key becomes the page's cookie, and leaves the address.
    const opened = await fetch(open?.url ?? "", { redirect: "manual" });
    expect(opened.status).toBe(303);
    expect(opened.headers.get("location")).toBe("/");
    const cookie = (opened.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect(opened.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Strict");
    const page = await fetch(url, { headers: { cookie } });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('src="/lib/talk/talk.js"');
    let now = { parts: { hear: "" } };
    for (let i = 0; i < 50 && now.parts.hear !== "ready"; i++) {
      now = (await (await post(`${url}engine/status`, {})).json()) as { parts: { hear: string } };
      if (now.parts.hear !== "ready") await new Promise((r) => setTimeout(r, 20));
    }
    expect(now.parts.hear).toBe("ready");
    const heard = (await (await post(`${url}engine/hear`, { pcm: "AAAA" })).json()) as {
      text: string;
    };
    expect(heard.text).toBe("zoom in");
  });

  it("streams the agent's answer, one event a line", async () => {
    const url = await start(async function* (line) {
      yield `Moving ${line}. `;
      yield { kind: "step", label: "Reading" };
      yield "Done.";
    });
    const res = await post(`${url}agent`, { line: "pricing" });
    expect(res.headers.get("content-type")).toBe("application/x-ndjson");
    const events = (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as unknown);
    expect(events).toEqual([
      { kind: "text", text: "Moving pricing. " },
      { kind: "step", label: "Reading" },
      { kind: "text", text: "Done." },
    ]);
  });

  it("says back what it heard when given no agent", async () => {
    const url = await start();
    expect(await (await post(`${url}agent`, { line: "hello" })).text()).toBe(
      `${JSON.stringify({ kind: "done", text: "You said: hello" })}\n`,
    );
  });

  it("stops the agent's work when the page stops asking", async () => {
    let stopped = false;
    const url = await start(async function* (_line, { signal }) {
      yield "Starting. ";
      await new Promise<void>((r) => {
        signal.addEventListener("abort", () => {
          stopped = true;
          r();
        });
      });
    });
    const ask = new AbortController();
    const res = await fetch(`${url}agent`, {
      method: "POST",
      headers: { "x-voice-key": open?.key ?? "" },
      body: JSON.stringify({ line: "a long job" }),
      signal: ask.signal,
    });
    const reader = res.body?.getReader();
    await reader?.read();
    ask.abort();
    await until(() => stopped);
    expect(stopped).toBe(true);
  });

  it("refuses another website, a name from outside, and switching the engine off", async () => {
    const url = await start();
    expect((await post(`${url}engine/status`, {}, { origin: "https://evil.example" })).status).toBe(
      403,
    );
    expect((await post(`${url}engine/status`, {}, { origin: url.slice(0, -1) })).status).toBe(200);
    expect(await raw(url, "/", "evil.example")).toBe(403);
    expect(await raw(url, "/", `localhost:${new URL(url).port}`)).toBe(401);
    expect((await post(`${url}engine/set`, { on: false })).status).toBe(404);
    expect((await post(`${url}agent`, {})).status).toBe(400);
  });

  it("gives only the package's own page files", async () => {
    const url = await start();
    expect((await fetch(`${url}lib/talk/index.html`)).status).toBe(200);
    expect(await raw(url, "/lib/../../package.json", "localhost")).toBe(404);
    expect(await raw(url, "/lib/%2e%2e/%2e%2e/package.json", "localhost")).toBe(404);
    expect((await fetch(`${url}lib/node/server.test.ts`)).status).toBe(404);
  });
});

describe("choosing on the talk page", () => {
  it("lists the agents, the first chosen, and answers with the one picked", async () => {
    open = await serve({
      engine: engine(),
      port: 0,
      agents: [
        { id: "a", label: "A", about: "first", agent: () => "From A." },
        { id: "b", label: "B", agent: () => "From B." },
      ],
    });
    const url = base(open);
    expect(await (await post(`${url}agents`, {})).json()).toEqual({
      agents: [
        { id: "a", label: "A", about: "first", models: [], efforts: [] },
        { id: "b", label: "B", models: [], efforts: [] },
      ],
      chosen: "a",
    });
    expect(await (await post(`${url}agent`, { line: "hi" })).text()).toContain("From A.");
    expect(
      ((await (await post(`${url}agents/choose`, { id: "b" })).json()) as { chosen: string })
        .chosen,
    ).toBe("b");
    expect(await (await post(`${url}agent`, { line: "hi" })).text()).toContain("From B.");
    expect((await post(`${url}agents/choose`, { id: "rm -rf" })).status).toBe(404);
  });

  it("gives the engine's models and voices, and switches a model", async () => {
    const url = await start();
    const models = (await (await post(`${url}engine/models`, {})).json()) as {
      hear: { chosen: string };
      detect: { chosen: string | null; optional: boolean };
    };
    expect(models.hear.chosen).toBe("fake-hear");
    expect(models.detect).toMatchObject({ chosen: null, optional: true });
    expect(
      ((await (await post(`${url}engine/voices`, {})).json()) as { voices: unknown[] }).voices,
    ).toEqual([]);
    const bad = await post(`${url}engine/choose`, { role: "hear", name: "nothing" });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain("No part named nothing");
  });
});

describe("an agent's model and effort", () => {
  const seen: { model?: string; effort?: string }[] = [];
  const tuned = {
    id: "t",
    label: "Tuned",
    models: [
      { name: "quick", efforts: ["low", "high"] },
      { name: "deep", efforts: ["max"] },
    ],
    defaults: { model: "quick", effort: "low" },
    agent: (_line: string, turn: { model?: string; effort?: string }) => {
      seen.push({
        ...(turn.model ? { model: turn.model } : {}),
        ...(turn.effort ? { effort: turn.effort } : {}),
      });
      return "ok";
    },
  };

  it("begins with its defaults, takes a pick from its lists, and gives it with each line", async () => {
    open = await serve({ engine: engine(), port: 0, agents: [tuned] });
    const url = base(open);
    const list = (await (await post(`${url}agents`, {})).json()) as {
      agents: { model?: string; effort?: string; models: { name: string; efforts: string[] }[] }[];
    };
    expect(list.agents[0]).toMatchObject({ model: "quick", effort: "low" });
    expect(list.agents[0]?.models.map((m) => [m.name, m.efforts])).toEqual([
      ["quick", ["low", "high"]],
      ["deep", ["max"]],
    ]);
    await post(`${url}agent`, { line: "one" });
    await post(`${url}agents/choose`, { id: "t", effort: "high" });
    await post(`${url}agent`, { line: "two" });
    // A model that doesn't take the effort picked: its own effort, not one it can't take.
    const deep = (await (await post(`${url}agents/choose`, { id: "t", model: "deep" })).json()) as {
      agents: { model?: string; effort?: string }[];
    };
    expect(deep.agents[0]).toEqual(expect.objectContaining({ model: "deep" }));
    expect(deep.agents[0]?.effort).toBeUndefined();
    await post(`${url}agent`, { line: "three" });
    expect(seen).toEqual([
      { model: "quick", effort: "low" },
      { model: "quick", effort: "high" },
      { model: "deep" },
    ]);
  });

  it("refuses a model or effort the agent doesn't offer", async () => {
    open = await serve({ engine: engine(), port: 0, agents: [tuned] });
    const url = base(open);
    const model = await post(`${url}agents/choose`, { id: "t", model: "quick; rm -rf ~" });
    expect(model.status).toBe(400);
    const effort = await post(`${url}agents/choose`, { id: "t", effort: "max" });
    expect(effort.status).toBe(400);
    expect(await effort.text()).toContain("takes no effort max");
  });
});

describe("the server's key", () => {
  it("refuses a call without this run's key, or with another, from any program on this computer", async () => {
    const url = await start(() => "Ran.");
    expect((await post(`${url}agent`, { line: "hi" }, { "x-voice-key": "" })).status).toBe(401);
    expect((await post(`${url}agent`, { line: "hi" }, { "x-voice-key": "guess" })).status).toBe(
      401,
    );
    expect(
      (await post(`${url}engine/status`, {}, { cookie: "voice-key=guess", "x-voice-key": "" }))
        .status,
    ).toBe(401);
    expect((await fetch(url)).status).toBe(401);
    expect(await (await post(`${url}agent`, { line: "hi" })).text()).toContain("Ran.");
    // The package's own files need no key: they are on npm.
    expect((await fetch(`${url}lib/talk/index.html`)).status).toBe(200);
  });

  it("works on a network address, from a page there", async () => {
    open = await serve({ engine: engine(), port: 0, host: "0.0.0.0", agent: () => "Ran." });
    const port = new URL(open.url).port;
    const res = await fetch(`http://127.0.0.1:${port}/agent`, {
      method: "POST",
      headers: { "x-voice-key": open.key, origin: `http://127.0.0.1:${port}` },
      body: JSON.stringify({ line: "hi" }),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Ran.");
  });
});

describe("starting", () => {
  it("loads the hearing models as soon as they are ready, before the first turn", async () => {
    let warmed = 0;
    open = await serve({
      engine: new VoiceEngine({
        dir: path.join(mkdtempSync(path.join(tmpdir(), "voice-server-")), "voice"),
        hear: {
          ...hearing,
          warm: () => {
            warmed++;
            return Promise.resolve();
          },
        },
        speak: speaking,
      }),
      port: 0,
    });
    await expect.poll(() => warmed).toBe(1);
  });
});

describe("the run's log", () => {
  it("keeps the page's events, each line asked and how it was answered", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "voice-runlog-"));
    open = await serve({ engine: engine(), port: 0, agent: () => "", log: dir });
    const at = base(open);
    expect(open.log).toContain(dir);
    await post(`${at}log`, {
      events: [{ kind: "dropped", caption: "tell me", heard: "", why: "no words", at: 1 }],
    });
    const res = await post(`${at}agent`, { line: "hello" });
    await res.text();
    const lines = async () =>
      (await readFile(open?.log ?? "", "utf8").catch(() => ""))
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>);
    await expect
      .poll(async () => (await lines()).map((l) => l.what))
      .toEqual(["serving", "page", "asked", "answered"]);
    const all = await lines();
    expect(all[1]).toMatchObject({ kind: "dropped", why: "no words" });
    expect(all[2]).toMatchObject({ line: "hello", agent: "agent" });
    // Nothing came back: said so, not taken for a reply.
    expect(all[3]).toMatchObject({ ended: "empty", chars: 0 });
  });

  it("keeps none with log: false", async () => {
    open = await serve({ engine: engine(), port: 0, log: false });
    expect(open.log).toBeNull();
  });
});
