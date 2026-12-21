/**
 * A conversation turn by turn, from what `Conversation` already tells: its events and its
 * messages. No DOM here: the panel draws it, tests read it, and an export is its JSON.
 */
import type { ConversationEvent, Message } from "../types.ts";
import type { LocalCommand } from "../local.ts";
import type { TurnNumbers } from "../timing.ts";

/** One turn: from the line heard to the reply, and where its time went. */
export type DevtoolsTurn = {
  /** 1 for the first turn of the conversation. */
  n: number;
  /** When the line was heard, in milliseconds since 1970. */
  at: number;
  heard: string;
  /** Said to the conversation itself ("never mind"), not asked of the agent. */
  command?: LocalCommand;
  /** The agent was asked; false when the app or the conversation answered at once. */
  asked: boolean;
  /** Each step the agent took, and when, in milliseconds after it was asked. */
  steps: { text: string; ms: number }[];
  /** The reply as it was written, and how much of it was said aloud. */
  reply: string;
  said: number;
  /** The person talked over it, or stopped it, before it was all said. */
  interrupted: boolean;
  /** Talked over (not stopped), this long after its first sound. */
  talkedOver?: { afterMs: number };
  /**
   * From the conversation's messages, as the panel came after it: no steps, no waterfall, and
   * `asked` says only that a reply came.
   */
  late?: boolean;
  /** The agent couldn't answer: why. */
  error?: string;
  /** Where the time went, once the reply's first sound began. */
  numbers?: TurnNumbers;
  /** Over: nothing more will come for it. */
  done: boolean;
};

/** A conversation's figures: its turns' times (from going quiet to the first sound). */
export type DevtoolsSummary = {
  turns: number;
  medianMs: number | null;
  p95Ms: number | null;
  interrupted: number;
  steps: number;
};

/** What Copy and Export give, and Open takes back. */
export type DevtoolsRecording = {
  format: "heyanurai-voice/devtools";
  version: 1;
  /** When it was made, in milliseconds since 1970. */
  savedAt: number;
  page?: string;
  userAgent?: string;
  summary: DevtoolsSummary;
  turns: DevtoolsTurn[];
  events: ConversationEvent[];
};

/** The time below which `p` of the values fall, by the nearest rank. */
function rank(sorted: readonly number[], p: number): number | null {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? null;
}

function median(sorted: readonly number[]): number | null {
  if (!sorted.length) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2
    ? (sorted[mid] ?? null)
    : Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}

export function summaryOf(turns: readonly DevtoolsTurn[]): DevtoolsSummary {
  const times = turns.flatMap((t) => (t.numbers ? [t.numbers.ms] : [])).sort((a, b) => a - b);
  return {
    turns: turns.length,
    medianMs: median(times),
    p95Ms: rank(times, 0.95),
    interrupted: turns.filter((t) => t.interrupted).length,
    steps: turns.reduce((n, t) => n + t.steps.length, 0),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** A turn as this panel saved it: every field it reads, of the right kind. */
function isTurn(v: unknown): v is DevtoolsTurn {
  if (!isObject(v)) return false;
  const t = v;
  return (
    num(t.n) &&
    num(t.at) &&
    typeof t.heard === "string" &&
    typeof t.asked === "boolean" &&
    Array.isArray(t.steps) &&
    t.steps.every((s) => isObject(s) && typeof s.text === "string" && num(s.ms)) &&
    typeof t.reply === "string" &&
    num(t.said) &&
    typeof t.interrupted === "boolean" &&
    typeof t.done === "boolean" &&
    (t.error === undefined || typeof t.error === "string") &&
    (t.command === undefined || typeof t.command === "string") &&
    (t.numbers === undefined || (isObject(t.numbers) && num(t.numbers.ms))) &&
    (t.talkedOver === undefined || (isObject(t.talkedOver) && num(t.talkedOver.afterMs)))
  );
}

/** Whether a parsed file is a recording this panel can show: its turns and events whole. */
export function isRecording(value: unknown): value is DevtoolsRecording {
  if (!isObject(value)) return false;
  const r = value;
  return (
    r.format === "heyanurai-voice/devtools" &&
    Array.isArray(r.turns) &&
    r.turns.every(isTurn) &&
    Array.isArray(r.events) &&
    r.events.every((e) => isObject(e) && typeof e.kind === "string" && num(e.at))
  );
}

/** The conversation as it goes: give it each event, and the messages as they change. */
export class Timeline {
  private events: ConversationEvent[] = [];
  private list: DevtoolsTurn[] = [];
  /** The person's message each turn began with, by turn, to find the agent's reply after it. */
  private userIds: (number | null)[] = [];
  /**
   * The agent's message that is each turn's reply, by turn, once it is known: taken only while
   * the turn is open, so what is said later (an announcement) is never one turn's reply.
   */
  private replyIds: (number | null)[] = [];
  private messages: readonly Message[] = [];
  private askedAt: number | null = null;
  private soundAt: number | null = null;
  private readonly tells = new Set<() => void>();

  /** At most this many events are kept; the oldest go first. Turns are all kept. */
  constructor(private readonly keep = 5000) {}

  get turns(): readonly DevtoolsTurn[] {
    return this.list;
  }
  get log(): readonly ConversationEvent[] {
    return this.events;
  }
  get summary(): DevtoolsSummary {
    return summaryOf(this.list);
  }

  /** Told whenever something changes; gives back a way to stop being told. */
  subscribe(tell: () => void): () => void {
    this.tells.add(tell);
    return () => {
      this.tells.delete(tell);
    };
  }
  private changed(): void {
    for (const tell of this.tells) tell();
  }

  /** Forget everything: what's next starts a new record. */
  clear(): void {
    this.reset();
    this.changed();
  }

  private reset(): void {
    this.events = [];
    this.list = [];
    this.userIds = [];
    this.replyIds = [];
    this.askedAt = null;
    this.soundAt = null;
  }

  /** The turn being worked on: the newest, until it is done. */
  private get open(): DevtoolsTurn | undefined {
    const last = this.list.at(-1);
    return last && !last.done ? last : undefined;
  }

  add(e: ConversationEvent): void {
    // A new conversation is a new record.
    if (e.kind === "started") this.reset();
    this.events.push(e);
    if (this.events.length > this.keep) this.events.splice(0, this.events.length - this.keep);
    switch (e.kind) {
      case "heard": {
        for (const t of this.list) t.done = true;
        const user = [...this.messages].reverse().find((m) => m.role === "user");
        this.userIds.push(user && user.text === e.text ? user.id : null);
        this.replyIds.push(null);
        this.askedAt = null;
        this.soundAt = null;
        this.list.push({
          n: this.list.length + 1,
          at: e.at,
          heard: e.text,
          ...(e.command ? { command: e.command } : {}),
          asked: false,
          steps: [],
          reply: "",
          said: 0,
          interrupted: false,
          // "Never mind" and "stop listening" get no reply: nothing more comes for them.
          done: e.command === "quiet" || e.command === "mic-off" || e.command === "end",
        });
        break;
      }
      case "asked": {
        const t = this.open;
        if (t) t.asked = true;
        this.askedAt = e.at;
        break;
      }
      case "step": {
        const t = this.open;
        if (t) t.steps.push({ text: e.text, ms: Math.max(0, e.at - (this.askedAt ?? t.at)) });
        break;
      }
      case "speaking": {
        // Without the messages (an app that gives only events), the reply is what was said.
        const t = this.open;
        if (t) this.soundAt ??= e.at;
        if (t && this.userIds[t.n - 1] === null) {
          t.reply = t.reply ? `${t.reply} ${e.text}` : e.text;
          t.said = t.reply.length;
        }
        break;
      }
      // Only the turn being answered: a sound after it is over (an announcement) is no one's.
      case "turn": {
        const t = this.open;
        if (t && !t.numbers) {
          const { kind: _kind, at: _at, ...numbers } = e;
          t.numbers = numbers;
        }
        break;
      }
      case "interrupted": {
        const t = this.open;
        if (t) {
          t.interrupted = true;
          t.talkedOver = { afterMs: Math.max(0, e.at - (this.soundAt ?? e.at)) };
        }
        break;
      }
      case "error": {
        const t = this.open;
        if (t) t.error = e.message;
        break;
      }
      // The answer is over, said or not (muted, or no sound came).
      case "idle": {
        const t = this.open;
        if (t) t.done = true;
        break;
      }
      case "stopped":
      case "ended": {
        for (const t of this.list) t.done = true;
        break;
      }
      default:
        break;
    }
    this.fromMessages();
    this.changed();
  }

  /**
   * What happened before the panel came, from the conversation's messages: each line and its
   * reply, and the reply's time. Only into an empty record.
   */
  seed(messages: readonly Message[]): void {
    this.messages = messages;
    if (this.list.length) return;
    for (const m of messages) {
      if (m.role !== "user") continue;
      const reply = messages.find((r) => r.id > m.id && r.role === "agent");
      const next = messages.find((r) => r.id > m.id && r.role === "user");
      const theirs = reply && !(next && next.id < reply.id) ? reply : undefined;
      this.userIds.push(m.id);
      this.replyIds.push(theirs?.id ?? null);
      this.list.push({
        n: this.list.length + 1,
        at: m.at,
        heard: m.text,
        asked: theirs !== undefined,
        steps: [],
        reply: "",
        said: 0,
        interrupted: false,
        late: true,
        // Whether the agent was asked can't be told from the messages: `asked` says a reply came.
        ...(theirs?.ms !== undefined ? { numbers: { ms: theirs.ms, asked: true } } : {}),
        done: true,
      });
    }
    this.fromMessages();
    this.changed();
  }

  /** The conversation's messages now (`get().messages`): each turn's reply comes from them. */
  setMessages(messages: readonly Message[]): void {
    if (messages === this.messages) return;
    this.messages = messages;
    if (this.fromMessages()) this.changed();
  }

  /** Each turn's reply, as the agent's message after the person's line has it. */
  private fromMessages(): boolean {
    let moved = false;
    this.list.forEach((t, i) => {
      const from = this.userIds[i];
      if (from === null || from === undefined) return;
      if (this.replyIds[i] == null && !t.done) {
        const reply = this.messages.find((m) => m.id > from && m.role === "agent");
        const next = this.messages.find((m) => m.id > from && m.role === "user");
        if (reply && !(next && next.id < reply.id)) this.replyIds[i] = reply.id;
      }
      const id = this.replyIds[i];
      const reply = id == null ? undefined : this.messages.find((m) => m.id === id);
      if (!reply) return;
      const interrupted = t.interrupted || reply.interrupted === true;
      if (t.reply === reply.text && t.said === reply.settled && t.interrupted === interrupted)
        return;
      t.reply = reply.text;
      t.said = reply.settled;
      t.interrupted = interrupted;
      if (reply.error && !t.error) t.error = reply.text;
      moved = true;
    });
    return moved;
  }

  toJSON(): DevtoolsRecording {
    /* eslint-disable @typescript-eslint/no-unnecessary-condition -- outside a page there may be no location or navigator */
    const where = globalThis.location?.pathname;
    const agent = globalThis.navigator?.userAgent;
    /* eslint-enable @typescript-eslint/no-unnecessary-condition */
    return {
      format: "heyanurai-voice/devtools",
      version: 1,
      savedAt: Date.now(),
      ...(where ? { page: where } : {}),
      ...(agent ? { userAgent: agent } : {}),
      summary: this.summary,
      turns: structuredClone(this.list),
      events: [...this.events],
    };
  }
}
