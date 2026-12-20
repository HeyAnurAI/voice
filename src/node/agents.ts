import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, constants } from "node:fs/promises";
import path from "node:path";
import type { Agent, ReplyEvent } from "../conversation.ts";
import { commandAgent } from "./command.ts";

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
};

/** Said to an agent with each line: it is being talked to, so it answers as one would. */
const BY_VOICE =
  "You are being talked to by voice: answer in a sentence or two of plain spoken words, with no Markdown, lists or code.";

/** A model or effort as a command is given it: names only, never anything a shell reads. */
const SAFE = /^[\w.:-]+$/;
const safe = (value: string | undefined) => (value && SAFE.test(value) ? value : undefined);

/** Says back what was heard: the voice tried alone, before an agent is given. */
export const echoAgent: AgentChoice = {
  id: "echo",
  label: "Echo",
  about: "Says back what it heard, to try the voice alone",
  agent: (line) => `You said: ${line}`,
};

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/**
 * Claude Code as the agent, one session for the whole conversation: the first line starts
 * it, and the rest go on in it, so "it" means what was just talked about. Haiku at low
 * effort to begin with, which answers in about a second and a half.
 */
export function claudeCodeAgent(options: { cwd?: string } = {}): AgentChoice {
  // A session per conversation: two pages, or a conversation begun again, don't share one.
  const sessions = new Map<string, { id: string; started: boolean; queue: Promise<void> }>();
  const sessionOf = (conversation: string) => {
    let s = sessions.get(conversation);
    if (!s) {
      s = { id: randomUUID(), started: false, queue: Promise.resolve() };
      sessions.set(conversation, s);
    }
    return s;
  };
  const quoted = JSON.stringify(BY_VOICE);
  return {
    id: "claude",
    label: "Claude Code",
    about: "claude -p · remembers this conversation",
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
        const session = s.id;
        const before = s.queue;
        let done: () => void = () => undefined;
        s.queue = new Promise<void>((resolve) => (done = resolve));
        try {
          await before;
          if (turn.signal.aborted) return;
          const model = safe(turn.model);
          const effort = safe(turn.effort);
          const run = (go: string) =>
            commandAgent(
              [
                "claude -p",
                go,
                ...(model ? [`--model ${model}`] : []),
                ...(effort ? [`--effort ${effort}`] : []),
                `--append-system-prompt ${quoted}`,
              ].join(" "),
              options,
            )(line, turn) as AsyncIterable<ReplyEvent | string>;
          // The session counts as begun once a run starts: one stopped mid-answer has made it,
          // and naming it again would be refused as in use.
          const resume = s.started;
          s.started = true;
          let first = true;
          for await (const chunk of run(
            resume ? `--resume ${session}` : `--session-id ${session}`,
          )) {
            // Stopped before Claude made the session at all: begin it now, rather than fail.
            if (
              first &&
              resume &&
              typeof chunk !== "string" &&
              chunk.kind === "error" &&
              /No conversation found/i.test(chunk.message)
            ) {
              for await (const again of run(`--session-id ${session}`)) yield again;
              return;
            }
            first = false;
            yield chunk;
          }
        } finally {
          done();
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

/** Codex as the agent, on the models its catalog lists; the first at low effort to begin with. */
export async function codexAgent(options: { cwd?: string } = {}): Promise<AgentChoice> {
  const models = await codexModels();
  const first = models[0];
  return {
    id: "codex",
    label: "Codex",
    about: "codex exec",
    models,
    ...(first
      ? {
          defaults: {
            model: first.name,
            ...(first.efforts?.includes("low") ? { effort: "low" } : {}),
          },
        }
      : {}),
    agent: (line, turn) => {
      const model = safe(turn.model);
      const effort = safe(turn.effort);
      const command = [
        "codex exec",
        ...(model ? [`-m ${model}`] : []),
        ...(effort ? [`-c model_reasoning_effort=${effort}`] : []),
        "-",
      ].join(" ");
      return commandAgent(command, options)(line, turn);
    },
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
      about: "gemini -p",
      agent: commandAgent(`gemini -p ${JSON.stringify(BY_VOICE)}`, options),
    });
  return [...found, echoAgent];
}
