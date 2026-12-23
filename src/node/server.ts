import { readFile } from "node:fs/promises";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { replyOf } from "../answer.ts";
import type { Agent, Message } from "../types.ts";
import { echoAgent, type AgentChoice } from "./agents.ts";
import { engineCalls } from "./calls.ts";
import { VoiceEngine } from "./engine.ts";
import { runLog } from "./run-log.ts";
import { partsFor, type PartsOptions, type Setup } from "./setups.ts";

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
  /**
   * Where this run's log goes (`defaultLogDir()`, in the system's temporary folder, by default),
   * each turn's events and agent requests as JSON lines, kept a week; false for none.
   */
  log?: string | false;
};

export type VoiceServer = {
  /** Where the talk page is, with this run's key: open it to talk. */
  url: string;
  /** This run's key: every call but the page's own files carries it, as the page's cookie does. */
  key: string;
  /** Stops listening and any answer under way, and lets go of the engine it made; files stay. */
  close: () => Promise<void>;
  /** This run's log file; null with `log: false`. */
  log: string | null;
};

/**
 * The engine with the models that come with this package: the `setup`'s (all of them by
 * default), with every other part offered too (Apple speech on a Mac, the computer's own
 * voice); `dir` as `VoiceEngine` takes it.
 */
export type DefaultEngineOptions = PartsOptions & {
  /** Where the models are kept; `defaultVoiceDir()` when left out. */
  dir?: string;
  /** Which models to start with: "recommended" (every model), "smaller" or "lightest". */
  setup?: Setup;
  /** The app's name, so switching voice off here leaves another app's models alone. */
  app?: string;
};

/**
 * The recommended engine: the models this package picks, and the rest offered as choices. A
 * packaged app passes its own `runtime`, `appleProgram` and `app`, and gets each improvement to
 * the picks with a version bump.
 */
export function defaultEngine(options: DefaultEngineOptions = {}): VoiceEngine {
  const { dir, setup, app, ...parts } = options;
  return new VoiceEngine({
    ...(dir ? { dir } : {}),
    ...partsFor(setup ?? "recommended", parts),
    app: app ?? "voice-server",
  });
}

/** What a page may ask of the engine: never to switch it off, which removes its files. */
const PAGE_CALLS = new Set([
  "status",
  "warm",
  "hear",
  "listen",
  "finished",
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
  const logged = options.log === false ? null : await runLog(options.log || undefined);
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
  // This run's key, and the answers under way, so closing stops them.
  const key = devKey() ?? randomBytes(18).toString("base64url");
  const answering = new Set<AbortController>();

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Another website can't ask this one anything: a page may ask only from where it is.
    const from = req.headers.origin;
    if (from && !origins.has(from) && from !== `http://${req.headers.host ?? ""}`) {
      return send(res, 403, "Not from here.");
    }
    // Nor can a name pointed at it from outside (DNS rebinding), while it listens on this computer only.
    if (LOOPBACK.has(host) && !LOOPBACK.has(hostname(req.headers.host))) {
      return send(res, 403, "Not from here.");
    }
    const url = new URL(req.url ?? "/", origin);
    // The page: opened with this run's key, which becomes its cookie and leaves the address.
    if (req.method === "GET" && url.pathname === "/") {
      if (same(url.searchParams.get("key"), key)) {
        res.writeHead(303, {
          location: "/",
          "set-cookie": `${COOKIE}=${key}; HttpOnly; SameSite=Strict; Path=/`,
        });
        res.end();
        return;
      }
      if (!same(cookieOf(req), key)) return send(res, 401, LOCKED);
      return file(res, url.pathname);
    }
    // The package's own files are anyone's: they are on npm.
    if (req.method === "GET") return file(res, url.pathname);
    if (req.method !== "POST") return send(res, 405, "Not allowed.");
    // Everything else needs this run's key: another program or person on this computer, or on
    // the network with `host`, can't talk to the agent without it.
    const given = req.headers["x-voice-key"];
    if (!same(typeof given === "string" ? given : cookieOf(req), key)) {
      return send(res, 401, LOCKED);
    }
    const body = await bodyOf(req);
    if (body === TOO_MUCH) return send(res, 413, "Too much.");
    if (url.pathname === "/agent") return answer(res, body);
    // The page's own events, for the run's log: what it heard, dropped, asked and said.
    if (url.pathname === "/log") {
      const events = (body as { events?: unknown } | null)?.events;
      if (Array.isArray(events))
        for (const e of events.slice(0, 200))
          if (e && typeof e === "object") logged?.write("page", e as Record<string, unknown>);
      return send(res, 204, "");
    }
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
        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- whatever JSON was sent, said back
        else return send(res, 400, `${next.label} has no model ${String(model)}.`);
      }
      if (effort !== undefined || model !== undefined) {
        const wanted = effort === undefined ? tune.effort : effort;
        const allowed = effortsOf(next, tune.model);
        if (wanted === null || wanted === "" || wanted === undefined) delete tune.effort;
        else if (typeof wanted === "string" && allowed.includes(wanted)) tune.effort = wanted;
        else if (effort === undefined) delete tune.effort;
        else
          // eslint-disable-next-line @typescript-eslint/no-base-to-string -- whatever JSON was sent, said back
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
    answering.add(stop);
    stop.signal.addEventListener("abort", () => answering.delete(stop), { once: true });
    // The page stopped the answer (or went): the agent's work stops too. Not once the answer
    // is over: the page goes then, and the agent's run is left to end by itself.
    let over = false;
    res.on("close", () => {
      if (!res.writableFinished && !over) stop.abort();
    });
    res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
    const from = Date.now();
    let firstText: number | undefined;
    let chars = 0;
    let steps = 0;
    let error: string | undefined;
    try {
      const agent = chosen.agent;
      const { model, effort } = tuned.get(chosen.id) ?? {};
      const { messages, conversationId } = (body ?? {}) as {
        messages?: unknown;
        conversationId?: unknown;
      };
      const turn = {
        signal: stop.signal,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        // The conversation so far, as the page sends it; this one line where it sends none.
        messages: Array.isArray(messages) ? (messages as Message[]) : [],
        conversationId:
          typeof conversationId === "string" && conversationId.length <= 200
            ? conversationId
            : "default",
      };
      logged?.write("asked", {
        line: line.trim(),
        agent: chosen.id,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        conversationId: turn.conversationId,
      });
      for await (const e of await replyOf(() => agent(line.trim(), turn))) {
        if (stop.signal.aborted) break;
        if (over) continue;
        if (e.kind === "text" && e.text) {
          firstText ??= Date.now() - from;
          chars += e.text.length;
        }
        if (e.kind === "step") steps++;
        if (e.kind === "error") error = e.message;
        if (e.kind === "done" && e.text) chars += e.text.length;
        res.write(`${JSON.stringify(e)}\n`);
        over = e.kind === "done" || e.kind === "error";
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      // The page is told why, rather than given silence.
      if (!stop.signal.aborted && !res.writableEnded)
        res.write(`${JSON.stringify({ kind: "error", message: error })}\n`);
    }
    logged?.write("answered", {
      ms: Date.now() - from,
      ...(firstText !== undefined ? { firstTextMs: firstText } : {}),
      chars,
      steps,
      // How it ended: an empty answer is said as one, it isn't a reply nobody hears.
      ended: error
        ? "error"
        : stop.signal.aborted
          ? "stopped"
          : !over
            ? "no end"
            : chars
              ? "done"
              : "empty",
      ...(error ? { error } : {}),
    });
    answering.delete(stop);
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
  // Loaded as soon as they are here: the first turn isn't kept waiting on that (about a second).
  void engine
    .setOn(true)
    .then(() => engine.fetchBehind())
    .then(() => engine.warm())
    .catch(() => undefined);
  logged?.write("serving", { url: origin, agents: agents.map((a) => a.id) });
  return {
    url: `${origin}/?key=${key}`,
    key,
    log: logged?.file ?? null,
    close: async () => {
      // Answers under way stop, and with them the agents' runs.
      for (const stop of answering) stop.abort();
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
      // The engine it made itself is its to let go of; one it was given is the caller's.
      if (!options.engine) await engine.close();
      for (const a of agents) await a.close?.();
    },
  };
}

const COOKIE = "voice-key";
const LOCKED =
  "This needs the address voice printed when it started: it carries a key, so only you can talk to it.";

/** The key `pnpm dev` keeps across its restarts; taken out of the environment, which agents get. */
function devKey(): string | undefined {
  const key = process.env.VOICE_DEV_KEY;
  delete process.env.VOICE_DEV_KEY;
  return key && key.length >= 24 ? key : undefined;
}

/** The key in the page's cookie. */
function cookieOf(req: IncomingMessage): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === COOKIE) return value.join("=");
  }
  return null;
}

/** Whether `given` is the key, in a time that says nothing about how close it was. */
function same(given: string | null | undefined, key: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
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
