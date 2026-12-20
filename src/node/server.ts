import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { replyOf } from "../answer.ts";
import type { Agent } from "../conversation.ts";
import { echoAgent, type AgentChoice } from "./agents.ts";
import { engineCalls } from "./calls.ts";
import { VoiceEngine } from "./engine.ts";
import { appleSpeech } from "./models/apple.ts";
import { moonshine } from "./models/moonshine.ts";
import { parakeet } from "./models/parakeet.ts";
import { phonon } from "./models/phonon.ts";
import { silero } from "./models/silero.ts";

export type ServeOptions = {
  /** What answers each line. Says back what it heard when neither this nor `agents` is given. */
  agent?: Agent;
  /**
   * Agents the talk page may pick from, the first chosen to begin with (`installedAgents()`
   * finds the ones on this computer). With `agent` too, that one comes first.
   */
  agents?: readonly AgentChoice[];
  /** Hears and speaks. The models that come with this package when left out, fetched as it starts. */
  engine?: VoiceEngine;
  /** 4400 when left out; 0 for any free port. */
  port?: number;
  /**
   * Where it listens: this computer only (127.0.0.1) when left out. Anything else lets
   * other computers talk to the agent, so give it only on a network you trust.
   */
  host?: string;
};

export type VoiceServer = {
  /** Where the talk page is. */
  url: string;
  /** Stops listening; the engine's files stay. */
  close: () => Promise<void>;
};

/**
 * The engine with the models that come with this package, each role's others offered
 * too (Apple speech on a Mac); `dir` as `VoiceEngine` takes it.
 */
export function defaultEngine(options: { dir?: string } = {}): VoiceEngine {
  return new VoiceEngine({
    ...(options.dir ? { dir: options.dir } : {}),
    ...(process.platform === "darwin" ? { choices: { hear: [appleSpeech()] } } : {}),
    hear: moonshine(),
    hearTurn: parakeet(),
    speak: phonon(),
    detect: silero(),
    app: "voice-server",
  });
}

/** What a page may ask of the engine: never to switch it off, which removes its files. */
const PAGE_CALLS = new Set([
  "status",
  "warm",
  "hear",
  "listen",
  "speak",
  "models",
  "choose",
  "voices",
]);
/** The most a request may send: half a minute of sound, as base64, with room to spare. */
const MOST_BYTES = 16 * 1024 * 1024;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

/**
 * A server to talk to an agent from a browser: the talk page at `/`, the engine's calls at
 * `POST /engine/<call>`, and the agent at `POST /agent`, which answers one JSON event a
 * line as it is written. The engine starts fetching its models as the server starts.
 */
export async function serve(options: ServeOptions = {}): Promise<VoiceServer> {
  const agents: AgentChoice[] = [
    ...(options.agent ? [{ id: "agent", label: "Your agent", agent: options.agent }] : []),
    ...(options.agents ?? []),
  ];
  if (!agents.length) agents.push(echoAgent);
  let chosen = agents[0] as AgentChoice;
  // Each agent's model and effort as picked, its defaults until then; undefined is its own.
  const tuned = new Map(agents.map((a) => [a.id, { ...a.defaults }]));
  const effortsOf = (a: AgentChoice, model: string | undefined) =>
    a.models?.find((m) => m.name === model)?.efforts ?? a.efforts ?? [];
  const listed = () => ({
    agents: agents.map((a) => ({
      id: a.id,
      label: a.label,
      ...(a.about ? { about: a.about } : {}),
      models: (a.models ?? []).map((m) => ({ ...m, efforts: effortsOf(a, m.name) })),
      efforts: a.efforts ?? [],
      ...tuned.get(a.id),
    })),
    chosen: chosen.id,
  });
  const engine = options.engine ?? defaultEngine();
  const calls = engineCalls(() => engine);
  const host = options.host ?? "127.0.0.1";
  // The package's own files, as built: the page, its script and the library it imports.
  const lib = fileURLToPath(new URL("../", import.meta.url));
  // Known once it listens: its own address, by either name this computer goes by.
  let origin = "";
  const origins = new Set<string>();

  const server = createServer();

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Another website can't ask this one anything, and neither can a name pointed at it
    // from outside (DNS rebinding), while it listens on this computer only.
    if (req.headers.origin && !origins.has(req.headers.origin)) {
      return send(res, 403, "Not from here.");
    }
    if (LOOPBACK.has(host) && !LOOPBACK.has(hostname(req.headers.host))) {
      return send(res, 403, "Not from here.");
    }
    const url = new URL(req.url ?? "/", origin);
    if (req.method === "GET") return file(res, url.pathname);
    if (req.method !== "POST") return send(res, 405, "Not allowed.");
    const body = await bodyOf(req);
    if (body === TOO_MUCH) return send(res, 413, "Too much.");
    if (url.pathname === "/agent") return answer(res, body);
    if (url.pathname === "/agents") return json(res, listed());
    if (url.pathname === "/agents/choose") {
      const { id, model, effort } = (body ?? {}) as {
        id?: unknown;
        model?: unknown;
        effort?: unknown;
      };
      const next = agents.find((a) => a.id === id);
      if (!next) return send(res, 404, "No such agent.");
      // Only what the agent offers: null or "" is its own default.
      const tune = { ...tuned.get(next.id) };
      if (model !== undefined) {
        if (model === null || model === "") delete tune.model;
        else if (typeof model === "string" && next.models?.some((m) => m.name === model))
          tune.model = model;
        else return send(res, 400, `${next.label} has no model ${String(model)}.`);
      }
      if (effort !== undefined || model !== undefined) {
        const wanted = effort === undefined ? tune.effort : effort;
        const allowed = effortsOf(next, tune.model);
        if (wanted === null || wanted === "" || wanted === undefined) delete tune.effort;
        else if (typeof wanted === "string" && allowed.includes(wanted)) tune.effort = wanted;
        else if (effort === undefined) delete tune.effort;
        else
          return send(res, 400, `${next.label} takes no effort ${String(wanted)} on this model.`);
      }
      tuned.set(next.id, tune);
      chosen = next;
      return json(res, listed());
    }
    const call = /^\/engine\/(\w+)$/.exec(url.pathname)?.[1];
    if (!call || !PAGE_CALLS.has(call)) return send(res, 404, "No such call.");
    try {
      json(
        res,
        await (calls[call as keyof typeof calls] as (a: unknown) => Promise<unknown>)(body),
      );
    } catch (e) {
      // What it can't do, said: a part it doesn't have, an empty role that can't be.
      send(res, 400, e instanceof Error ? e.message : String(e));
    }
  }

  async function answer(res: ServerResponse, body: unknown): Promise<void> {
    const line = (body as { line?: unknown } | null)?.line;
    if (typeof line !== "string" || !line.trim()) return send(res, 400, "No line.");
    const stop = new AbortController();
    // The page stopped the answer (or went): the agent's work stops too.
    res.on("close", () => {
      if (!res.writableFinished) stop.abort();
    });
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    try {
      const agent = chosen.agent;
      const { model, effort } = tuned.get(chosen.id) ?? {};
      const turn = {
        signal: stop.signal,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
      };
      for await (const e of await replyOf(() => agent(line.trim(), turn))) {
        if (stop.signal.aborted) break;
        res.write(`${JSON.stringify(e)}\n`);
      }
    } catch (e) {
      if (!stop.signal.aborted) console.warn("[voice] the agent failed:", e);
    }
    res.end();
  }

  async function file(res: ServerResponse, at: string): Promise<void> {
    // Browsers ask for /favicon.ico by themselves: the logo.
    const rel =
      at === "/"
        ? "talk/index.html"
        : at === "/favicon.ico"
          ? "logo.svg"
          : at.startsWith("/lib/")
            ? at.slice(5)
            : null;
    const full = rel === null ? null : path.resolve(lib, rel);
    if (!full || !full.startsWith(lib) || !TYPES[path.extname(full)])
      return send(res, 404, "Not here.");
    const text = await readFile(full).catch(() => null);
    if (!text) return send(res, 404, "Not here.");
    res.writeHead(200, { "content-type": TYPES[path.extname(full)] ?? "text/plain" });
    res.end(text);
  }

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 4400, host, () => {
      resolve((server.address() as AddressInfo).port);
    });
  });
  const shown = LOOPBACK.has(host) ? "localhost" : host.includes(":") ? `[${host}]` : host;
  origin = `http://${shown}:${String(port)}`;
  origins.add(origin);
  if (LOOPBACK.has(host)) origins.add(`http://127.0.0.1:${String(port)}`);
  server.on("request", (req: IncomingMessage, res: ServerResponse) => {
    void handle(req, res).catch((e: unknown) => {
      console.warn("[voice] a request failed:", e);
      if (!res.headersSent) send(res, 500, "Something went wrong.");
      else res.end();
    });
  });
  void engine.setOn(true);
  return {
    url: `${origin}/`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** A Host header's name, without its port. */
function hostname(value: string | undefined): string {
  if (!value) return "";
  if (value.startsWith("[")) return value.slice(0, value.indexOf("]") + 1);
  return value.split(":")[0] ?? "";
}

function json(res: ServerResponse, value: unknown): void {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

function send(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(text);
}

const TOO_MUCH = Symbol("too much");

/** The request's JSON; `TOO_MUCH` when it is larger than any call needs. */
async function bodyOf(req: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MOST_BYTES) return TOO_MUCH;
    parts.push(chunk);
  }
  const text = Buffer.concat(parts).toString("utf8");
  try {
    return text ? (JSON.parse(text) as unknown) : {};
  } catch {
    return {};
  }
}
