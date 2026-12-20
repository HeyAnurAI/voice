import { randomUUID } from "node:crypto";
import { access, constants } from "node:fs/promises";
import path from "node:path";
import type { Agent } from "../conversation.ts";
import { commandAgent } from "./command.ts";

/** An agent a talk page may pick: what it shows, and what answers. */
export type AgentChoice = {
  /** What it is picked by. */
  id: string;
  /** Its name for people: "Claude Code". */
  label: string;
  /** In a few words: "claude -p · remembers this conversation". */
  about?: string;
  agent: Agent;
};

/** Said to an agent with each line: it is being talked to, so it answers as one would. */
const BY_VOICE =
  "You are being talked to by voice: answer in a sentence or two of plain spoken words, with no Markdown, lists or code.";

/** Says back what was heard: the voice tried alone, before an agent is given. */
export const echoAgent: AgentChoice = {
  id: "echo",
  label: "Echo",
  about: "Says back what it heard, to try the voice alone",
  agent: (line) => `You said: ${line}`,
};

/**
 * Claude Code as the agent, one session for the whole conversation: the first line starts
 * it, and the rest go on in it, so "it" means what was just talked about.
 */
export function claudeCodeAgent(options: { cwd?: string } = {}): AgentChoice {
  const session = randomUUID();
  let started = false;
  const quoted = JSON.stringify(BY_VOICE);
  return {
    id: "claude",
    label: "Claude Code",
    about: "claude -p · remembers this conversation",
    agent: (line, turn) => ({
      async *[Symbol.asyncIterator]() {
        const go = started ? `--resume ${session}` : `--session-id ${session}`;
        const run = commandAgent(`claude -p ${go} --append-system-prompt ${quoted}`, options);
        for await (const chunk of run(line, turn) as AsyncIterable<string>) {
          // Its session exists once it has answered: the next line goes on in it.
          started = true;
          yield chunk;
        }
      },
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
  if (await onPath("codex"))
    found.push({
      id: "codex",
      label: "Codex",
      about: "codex exec",
      agent: commandAgent("codex exec -", options),
    });
  if (await onPath("gemini"))
    found.push({
      id: "gemini",
      label: "Gemini",
      about: "gemini -p",
      agent: commandAgent(`gemini -p ${JSON.stringify(BY_VOICE)}`, options),
    });
  return [...found, echoAgent];
}
