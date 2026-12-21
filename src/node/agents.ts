import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, constants } from "node:fs/promises";
import path from "node:path";
import type { Agent, ReplyEvent } from "../types.ts";
import { startCommand, type CommandRun } from "./command.ts";

/** A model an agent can run on, for a picker. */
export type AgentModel = {
  /** What the agent's tool is given: "haiku". */
  name: string;
  /** Its name for people: "Haiku". `name` when left out. */
  label?: string;
  about?: string;
  /** The efforts it takes, lowest first; the agent's `efforts` when left out. */
  efforts?: readonly string[];
};

/** An agent a talk page may pick: what it shows, and what answers. */
export type AgentChoice = {
  /** What it is picked by. */
  id: string;
  /** Its name for people: "Claude Code". */
  label: string;
  /** In a few words: "claude -p · remembers this conversation". */
  about?: string;
  /** Answers each line, on the model and effort its `Turn` names. */
  agent: Agent;
  /** The models it can run on; none for an agent that can't be told one. */
  models?: readonly AgentModel[];
  /** The efforts it takes, lowest first, where a model doesn't list its own. */
  efforts?: readonly string[];
  /** What is picked until the person picks: quick ones suit talking. */
  defaults?: { model?: string; effort?: string };
  /** Lets go of what it keeps running between lines, such as a run started ahead. */
  close?: () => Promise<void>;
};

/** Said to an agent with each line: it is being talked to, so it answers as one would. */
const BY_VOICE =
  "You are being talked to by voice: answer in a sentence or two of plain spoken words, with no Markdown, lists or code.";

/** A model, effort or conversation as a command is given it: a name, never an option or anything a shell reads. */
const SAFE = /^\w[\w.:-]*$/;
const safe = (value: string | undefined) => (value && SAFE.test(value) ? value : undefined);

/** Says back what was heard: the voice tried alone, before an agent is given. */
export const echoAgent: AgentChoice = {
  id: "echo",
  label: "Echo",
  about: "Says back what it heard, to try the voice alone",
  agent: (line) => `You said: ${line}`,
};

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/** Claude Code told to take its line and write its answer as JSON events, a line each, as it goes. */
const CLAUDE_STREAMED =
  "--input-format stream-json --output-format stream-json --verbose --include-partial-messages";
/** A run started ahead is let go when no line has come for this long. */
const AHEAD_MS = 10 * 60_000;

type ClaudeLine = {
  type?: string;
  parent_tool_use_id?: string | null;
  event?: {
    type?: string;
    delta?: { type?: string; text?: string };
    content_block?: { type?: string; name?: string };
  };
  is_error?: boolean;
  result?: string;
  errors?: string[];
  session_id?: string;
};

/**
 * Claude Code's output as a reply: its words as they are written, each tool as a step, and
 * its end when it says so, which is before the run itself ends. A line that isn't one of
 * its events is said as written.
 */
async function* claudeReply(
  chunks: AsyncIterable<string | ReplyEvent>,
  onSession: (id: string) => void = () => undefined,
): AsyncGenerator<ReplyEvent | string> {
  let rest = "";
  let wrote = false;
  const read = function* (one: string): Generator<ReplyEvent | string> {
    let j: ClaudeLine | null = null;
    try {
      j = JSON.parse(one) as ClaudeLine | null;
    } catch {
      // Not an event.
    }
    if (!j || typeof j !== "object" || typeof j.type !== "string") {
      if (one.trim()) yield `${one}\n`;
      return;
    }
    if (typeof j.session_id === "string" && SAFE.test(j.session_id)) onSession(j.session_id);
    // A helper agent's words are its own, not the reply.
    if (j.type === "stream_event" && !j.parent_tool_use_id) {
      const e = j.event;
      if (e?.type === "content_block_delta" && e.delta?.type === "text_delta" && e.delta.text) {
        wrote = true;
        yield { kind: "text", text: e.delta.text };
      } else if (e?.type === "content_block_start" && e.content_block?.type === "tool_use")
        yield { kind: "step", ...(e.content_block.name ? { label: e.content_block.name } : {}) };
    } else if (j.type === "result") {
      if (j.is_error)
        yield { kind: "error", message: j.errors?.[0] ?? j.result ?? "it stopped with an error." };
      else yield { kind: "done", ...(!wrote && j.result ? { text: j.result } : {}) };
    }
  };
  for await (const chunk of chunks) {
    if (typeof chunk !== "string") {
      yield chunk;
      continue;
    }
    rest += chunk;
    for (let at = rest.indexOf("\n"); at >= 0; at = rest.indexOf("\n")) {
      const one = rest.slice(0, at);
      rest = rest.slice(at + 1);
      yield* read(one);
    }
  }
  yield* read(rest);
}

/**
 * Claude Code as the agent, one session for the whole conversation: the first line starts
 * it, and the rest go on in it, so "it" means what was just talked about. Its words are
 * said as it writes them, and the next line's run is started as each answer ends
 * (`startAhead: false` for none waiting), so it has started when the line comes. Haiku at
 * low effort to begin with, which says its first sentence in about a second.
 */
export function claudeCodeAgent(options: { cwd?: string; startAhead?: boolean } = {}): AgentChoice {
  // A session per conversation: two pages, or a conversation begun again, don't share one.
  type Ahead = { run: CommandRun; command: string; timer: ReturnType<typeof setTimeout> };
  const sessions = new Map<
    string,
    { id: string; started: boolean; queue: Promise<void>; ahead: Ahead | null }
  >();
  const sessionOf = (conversation: string) => {
    let s = sessions.get(conversation);
    if (!s) {
      s = { id: randomUUID(), started: false, queue: Promise.resolve(), ahead: null };
      sessions.set(conversation, s);
    }
    return s;
  };
  const quoted = JSON.stringify(BY_VOICE);
  const commandFor = (go: string, model?: string, effort?: string) =>
    [
      "claude -p",
      go,
      ...(model ? [`--model ${model}`] : []),
      ...(effort ? [`--effort ${effort}`] : []),
      `--append-system-prompt ${quoted}`,
      CLAUDE_STREAMED,
    ].join(" ");
  return {
    id: "claude",
    label: "Claude Code",
    about: "claude -p · remembers this conversation",
    close: () => {
      for (const s of sessions.values()) {
        if (s.ahead) clearTimeout(s.ahead.timer);
        s.ahead?.run.stop();
        s.ahead = null;
      }
      return Promise.resolve();
    },
    models: [
      { name: "haiku", label: "Haiku", about: "Quickest" },
      { name: "sonnet", label: "Sonnet" },
      { name: "opus", label: "Opus" },
      { name: "fable", label: "Fable" },
    ],
    efforts: CLAUDE_EFFORTS,
    defaults: { model: "haiku", effort: "low" },
    agent: (line, turn) => ({
      async *[Symbol.asyncIterator]() {
        // One turn at a time in a session: Claude Code refuses a second run while one is on.
        const s = sessionOf(turn.conversationId);
        const before = s.queue;
        let done: () => void = () => undefined;
        s.queue = new Promise<void>((resolve) => (done = resolve));
        // The run this turn made, last: the queue moves on when it has ended, not when its words have.
        let last: CommandRun | null = null;
        const model = safe(turn.model);
        const effort = safe(turn.effort);
        try {
          await before;
          if (turn.signal.aborted) return;
          const said = `${JSON.stringify({ type: "user", message: { role: "user", content: line } })}\n`;
          const run = (go: string) => {
            const command = commandFor(go, model, effort);
            // The run started ahead, when it is this one and still waiting; else one made now.
            const ahead = s.ahead;
            s.ahead = null;
            if (ahead) clearTimeout(ahead.timer);
            if (ahead && ahead.command !== command) ahead.run.stop();
            last =
              ahead?.command === command && ahead.run.waiting()
                ? ahead.run
                : startCommand(command, options);
            // Gone on in the session Claude says it kept, should that not be the one it was given.
            return claudeReply(last.ask(said, turn.signal), (id) => (s.id = id));
          };
          // The session counts as begun once a run starts: one stopped mid-answer has made it,
          // and naming it again would be refused as in use.
          const resume = s.started;
          s.started = true;
          let first = true;
          for await (const chunk of run(resume ? `--resume ${s.id}` : `--session-id ${s.id}`)) {
            // Not there (stopped before Claude made it, or not kept): begin a new one, rather than fail.
            if (
              first &&
              resume &&
              typeof chunk !== "string" &&
              chunk.kind === "error" &&
              /No conversation found/i.test(chunk.message)
            ) {
              s.id = randomUUID();
              for await (const again of run(`--session-id ${s.id}`)) yield again;
              return;
            }
            first = false;
            yield chunk;
          }
        } finally {
          const ran = last as CommandRun | null;
          void (ran ? ran.ended : Promise.resolve(null)).then(() => {
            // The next line's run, begun now: it waits for its line, started.
            if (ran && options.startAhead !== false && !s.ahead) {
              const command = commandFor(`--resume ${s.id}`, model, effort);
              const run = startCommand(command, options);
              const timer = setTimeout(() => {
                if (s.ahead?.run === run) s.ahead = null;
                run.stop();
              }, AHEAD_MS);
              timer.unref();
              s.ahead = { run, command, timer };
            }
            done();
          });
        }
      },
    }),
  };
}

/** Codex's own list of the models it offers, each with the efforts it takes. */
async function codexModels(): Promise<AgentModel[]> {
  const text = await new Promise<string>((resolve) => {
    execFile(
      "codex",
      ["debug", "models"],
      { shell: process.platform === "win32", timeout: 15_000, maxBuffer: 32 * 1024 * 1024 },
      (e, out) => {
        resolve(e ? "" : out);
      },
    );
  });
  try {
    const { models } = JSON.parse(text) as {
      models: {
        slug: string;
        display_name?: string;
        description?: string;
        visibility?: string;
        supported_reasoning_levels?: { effort: string }[];
      }[];
    };
    return models
      .filter((m) => m.visibility === "list" && SAFE.test(m.slug))
      .map((m) => ({
        name: m.slug,
        label: m.display_name ?? m.slug,
        ...(m.description ? { about: m.description } : {}),
        efforts: (m.supported_reasoning_levels ?? [])
          .map((l) => l.effort)
          .filter((e) => SAFE.test(e)),
      }));
  } catch {
    return [];
  }
}

/** A tool's JSON events, a line each, read as they come; a line that isn't one is said as written. */
async function* eventLines(
  chunks: AsyncIterable<string | ReplyEvent>,
  read: (event: Record<string, unknown>) => Iterable<ReplyEvent | string>,
): AsyncGenerator<ReplyEvent | string> {
  let rest = "";
  const one = function* (line: string): Generator<ReplyEvent | string> {
    let j: unknown = null;
    try {
      j = JSON.parse(line);
    } catch {
      // Not an event.
    }
    if (j && typeof j === "object" && typeof (j as { type?: unknown }).type === "string")
      yield* read(j as Record<string, unknown>);
    else if (line.trim()) yield `${line}\n`;
  };
  for await (const chunk of chunks) {
    if (typeof chunk !== "string") {
      yield chunk;
      continue;
    }
    rest += chunk;
    for (let at = rest.indexOf("\n"); at >= 0; at = rest.indexOf("\n")) {
      yield* one(rest.slice(0, at));
      rest = rest.slice(at + 1);
    }
  }
  yield* one(rest);
}

type Said = (event: Record<string, unknown>, kept: (id: string) => void) => Iterable<ReplyEvent>;

/**
 * A command-line agent that keeps its own conversation: the first line starts one, and each
 * line after goes on in it, by the id the tool itself reported. One turn at a time in a
 * conversation; one the tool can't find any more is begun again, rather than failing.
 */
function rememberingAgent(o: {
  /** The command for a line: going on in `resume` when given, else a new conversation. */
  command: (resume: string | null, model?: string, effort?: string) => string;
  /** Its events as the reply, `kept` given the conversation's id when the tool says it. */
  said: Said;
  /** What the tool says when the conversation to go on in isn't there. */
  gone: RegExp;
  cwd?: string;
}): Agent {
  const conversations = new Map<string, { id: string | null; queue: Promise<void> }>();
  return (line, turn) => ({
    async *[Symbol.asyncIterator]() {
      let c = conversations.get(turn.conversationId);
      if (!c) conversations.set(turn.conversationId, (c = { id: null, queue: Promise.resolve() }));
      const it = c;
      const before = it.queue;
      let done: () => void = () => undefined;
      it.queue = new Promise<void>((resolve) => (done = resolve));
      let last: CommandRun | null = null;
      try {
        await before;
        if (turn.signal.aborted) return;
        const model = safe(turn.model);
        const effort = safe(turn.effort);
        const run = (resume: string | null) => {
          last = startCommand(o.command(resume, model, effort), o.cwd ? { cwd: o.cwd } : {});
          return eventLines(last.ask(`${line}\n`, turn.signal), (e) =>
            o.said(e, (id) => {
              if (SAFE.test(id)) it.id = id;
            }),
          );
        };
        const resume = it.id;
        let first = true;
        for await (const chunk of run(resume)) {
          if (
            first &&
            resume &&
            typeof chunk !== "string" &&
            chunk.kind === "error" &&
            o.gone.test(chunk.message)
          ) {
            it.id = null;
            for await (const again of run(null)) yield again;
            return;
          }
          first = false;
          yield chunk;
        }
      } finally {
        const ran = last as CommandRun | null;
        void (ran ? ran.ended : Promise.resolve(null)).then(() => done());
      }
    },
  });
}

/** Codex's events as the reply: its messages, each tool as a step, the thread it kept. */
const codexSaid: Said = function* (e, kept) {
  const item = (e.item ?? {}) as { type?: string; text?: string };
  if (e.type === "thread.started" && typeof e.thread_id === "string") kept(e.thread_id);
  else if (
    e.type === "item.started" &&
    item.type &&
    item.type !== "agent_message" &&
    item.type !== "reasoning"
  )
    yield { kind: "step", label: item.type.replace(/_/g, " ") };
  else if (e.type === "item.completed" && item.type === "agent_message" && item.text)
    yield { kind: "text", text: `${item.text} ` };
  else if (e.type === "turn.failed")
    yield {
      kind: "error",
      message:
        (e.error as { message?: string } | undefined)?.message ?? "it stopped with an error.",
    };
  else if (e.type === "turn.completed") yield { kind: "done" };
};

/** Gemini's events as the reply: its words as written, each tool as a step, the session it kept. */
const geminiSaid: Said = function* (e, kept) {
  if (e.type === "init" && typeof e.session_id === "string") kept(e.session_id);
  else if (e.type === "message" && e.role === "assistant" && typeof e.content === "string")
    yield { kind: "text", text: e.content };
  else if (e.type === "tool_use")
    yield { kind: "step", ...(typeof e.tool_name === "string" ? { label: e.tool_name } : {}) };
  else if (e.type === "result")
    yield e.status === "error"
      ? {
          kind: "error",
          message:
            (e.error as { message?: string } | undefined)?.message ?? "it stopped with an error.",
        }
      : { kind: "done" };
};

/** Codex as the agent, on the models its catalog lists; the first at low effort to begin with. */
export async function codexAgent(options: { cwd?: string } = {}): Promise<AgentChoice> {
  const models = await codexModels();
  const first = models[0];
  return {
    id: "codex",
    label: "Codex",
    about: "codex exec · remembers this conversation",
    models,
    ...(first
      ? {
          defaults: {
            model: first.name,
            ...(first.efforts?.includes("low") ? { effort: "low" } : {}),
          },
        }
      : {}),
    agent: rememberingAgent({
      command: (resume, model, effort) =>
        [
          resume ? `codex exec resume ${resume}` : "codex exec",
          "--json",
          ...(model ? [`-m ${model}`] : []),
          ...(effort ? [`-c model_reasoning_effort=${effort}`] : []),
          "-",
        ].join(" "),
      said: codexSaid,
      gone: /no rollout found|thread not found|session not found/i,
      ...options,
    }),
  };
}

/** Whether `name` is a program on this computer's PATH. */
async function onPath(name: string): Promise<boolean> {
  const exts =
    process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD").split(";") : [""];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean))
    for (const ext of exts)
      if (
        await access(path.join(dir, name + ext.toLowerCase()), constants.X_OK).then(
          () => true,
          () => false,
        )
      )
        return true;
  return false;
}

/**
 * The agents found on this computer, then Echo: Claude Code, Codex and Gemini, each run as
 * its command-line tool in `cwd`.
 */
export async function installedAgents(options: { cwd?: string } = {}): Promise<AgentChoice[]> {
  const found: AgentChoice[] = [];
  if (await onPath("claude")) found.push(claudeCodeAgent(options));
  if (await onPath("codex")) found.push(await codexAgent(options));
  if (await onPath("gemini"))
    found.push({
      id: "gemini",
      label: "Gemini",
      about: "gemini -p · remembers this conversation",
      agent: rememberingAgent({
        command: (resume) =>
          [
            `gemini -p ${JSON.stringify(BY_VOICE)} -o stream-json`,
            ...(resume ? [`--resume ${resume}`] : []),
          ].join(" "),
        said: geminiSaid,
        gone: /Invalid session identifier|No previous sessions found|--list-sessions/i,
        ...options,
      }),
    });
  return [...found, echoAgent];
}
