/**
 * Voice flows under test: recorded speech played into a real `Conversation`, as a person would
 * say it, through the engine's real hearing and turn-taking. In a browser test (vitest's browser
 * mode, Playwright): the conversation needs a page's audio. Each sound plays in real time.
 *
 * ```ts
 * const call = await TestConversation.start({ engine, agent });
 * const turn = await call.say(await (await fetch("/fixtures/risks.wav")).arrayBuffer());
 * expect(turn?.heard).toMatch(/risks/i);
 * await call.stop();
 * ```
 */
import { Conversation } from "./conversation.ts";
import type { ConversationEvent, ConversationOptions } from "./types.ts";
import type { LocalCommand } from "./local.ts";
import type { TurnNumbers } from "./timing.ts";

/** Speech to play: a WAV (or any sound the browser decodes), or where to fetch it. */
export type Sound = ArrayBuffer | Uint8Array | Blob | string | URL;

/** When a sound was played, in ms since the conversation started. */
export type Played = { start: number; end: number };

/**
 * Something the conversation did, as it gave it, and when: `sinceStartMs` after it started. An
 * event's own `ms` (a turn's, a hearing's) is its own, as `onEvent` has it.
 */
export type TimelineEvent = ConversationEvent & { sinceStartMs: number };

/** One turn of the person's, and what came of it. */
export type TestTurn = {
  /** The line acted on, as the agent was given it. */
  heard: string;
  /** What it was, said to the conversation itself ("never mind", "say that again"). */
  command?: LocalCommand;
  /** Whether the agent was asked. A command or a shortcut isn't. */
  asked: boolean;
  /** The labels of the agent's steps. */
  steps: string[];
  /** Each sentence said back, in order. */
  said: string[];
  /** Whether the person talked over the reply and stopped it. */
  interrupted: boolean;
  /** Why the agent couldn't answer. */
  error?: string;
  /** Where the turn's time went, once its reply began to sound. */
  numbers?: TurnNumbers;
  /** When it was heard, in ms since the conversation started. */
  at: number;
};

export type PlayOptions = {
  /** Start this long from now, in ms; at once by default. */
  delay?: number;
};

export type SayOptions = PlayOptions & {
  /** How long to wait for the turn and its reply, in ms; 30 s by default. */
  timeoutMs?: number;
  /** How long after the sound ends nothing heard means nothing was; 5 s by default. */
  quietMs?: number;
};

/** How long the conversation is back to listening, with nothing happening, before a turn is over. */
const SETTLED_MS = 400;

/**
 * A conversation whose microphone is sound the test plays. Its options are `Conversation`'s; the
 * engine and agent are the test's to choose: the real engine (`voiceCommands` in
 * `@heyanurai/voice/node` reaches one from a vitest browser test), the app's own agent.
 * The page's microphone is replaced while it runs, so one runs at a time.
 */
export class TestConversation {
  /** The conversation under test, for what the kit doesn't wrap. */
  readonly conversation: Conversation;
  /** Everything it did, in order. */
  readonly timeline: TimelineEvent[] = [];
  /** Each turn it heard, in order. */
  readonly turns: TestTurn[] = [];

  private readonly started = Date.now();
  private readonly waiters = new Set<() => void>();
  private lastEventAt = Date.now();

  private constructor(
    options: ConversationOptions,
    private readonly audio: AudioContext,
    private readonly mic: MediaStreamAudioDestinationNode,
    private readonly real: MediaDevices["getUserMedia"],
  ) {
    this.conversation = new Conversation({
      ...options,
      onEvent: (event) => {
        this.note(event);
        options.onEvent?.(event);
      },
    });
    this.conversation.subscribe(() => {
      this.wake();
    });
  }

  /** Starts it with its microphone open, ready for the first sound. */
  static async start(options: ConversationOptions): Promise<TestConversation> {
    const audio = new AudioContext({ sampleRate: 48_000 });
    const mic = audio.createMediaStreamDestination();
    const devices = navigator.mediaDevices;
    const real = devices.getUserMedia.bind(devices);
    // Each ask gets its own tracks: one stopped (the microphone switched off) leaves the rest.
    devices.getUserMedia = () =>
      Promise.resolve(new MediaStream(mic.stream.getAudioTracks().map((t) => t.clone())));
    const call = new TestConversation(options, audio, mic, real);
    try {
      await call.conversation.start();
      // The room's quiet, heard for a moment, as a person's microphone would be before they speak.
      await sleep(300);
    } catch (e) {
      await call.stop();
      throw e;
    }
    return call;
  }

  /** Ms since it started. */
  get ms(): number {
    return Date.now() - this.started;
  }

  /** Plays a sound into the microphone, as the person saying it; resolves once it has all played. */
  async play(sound: Sound, options: PlayOptions = {}): Promise<Played> {
    const buffer = await this.audio.decodeAudioData(await bytesOf(sound));
    const node = this.audio.createBufferSource();
    node.buffer = buffer;
    node.connect(this.mic);
    const at = this.audio.currentTime + Math.max(0, options.delay ?? 0) / 1000;
    const start = this.ms + Math.max(0, options.delay ?? 0);
    const ended = new Promise<void>((r) => (node.onended = () => r()));
    node.start(at);
    await ended;
    return { start, end: this.ms };
  }

  /**
   * Says a sound to the conversation, and waits for what comes of it: the turn it heard and its
   * reply, said to the end, or stopped. Null where nothing was heard (a cough, a murmur). Where
   * it was heard as more than one turn (cut off at a pause), the first; `turns` has them all.
   */
  async say(sound: Sound, options: SayOptions = {}): Promise<TestTurn | null> {
    const from = this.turns.length;
    const played = await this.play(sound, options);
    const until = Date.now() + (options.timeoutMs ?? 30_000);
    const quietUntil = Date.now() + (options.quietMs ?? 5_000);
    for (;;) {
      // The first turn heard from it: words said over its reply after are turns of their own.
      const turn = this.turns.slice(from).find((t) => t.at >= played.start);
      if (turn && this.settled()) return turn;
      if (!turn && Date.now() > quietUntil && this.settled()) return null;
      if (Date.now() > until)
        throw new Error(`Nothing came of the sound in ${String(options.timeoutMs ?? 30_000)} ms.`);
      await this.change(100);
    }
  }

  /** The next event of a kind, from now. */
  async next<K extends ConversationEvent["kind"]>(
    kind: K,
    { timeoutMs = 30_000 }: { timeoutMs?: number } = {},
  ): Promise<Extract<TimelineEvent, { kind: K }>> {
    const from = this.timeline.length;
    const until = Date.now() + timeoutMs;
    for (;;) {
      const found = this.timeline.slice(from).find((e) => e.kind === kind);
      if (found) return found as Extract<TimelineEvent, { kind: K }>;
      if (Date.now() > until) throw new Error(`No ${kind} in ${String(timeoutMs)} ms.`);
      await this.change(100);
    }
  }

  /** Stops the conversation and gives the page its own microphone back. */
  async stop(): Promise<void> {
    this.conversation.stop();
    navigator.mediaDevices.getUserMedia = this.real;
    await this.audio.close().catch(() => undefined);
  }

  /** Back to listening, nothing under way, and nothing happening for a moment. */
  private settled(): boolean {
    const state = this.conversation.get();
    return (
      state.phase === "listening" && !state.heard && Date.now() - this.lastEventAt > SETTLED_MS
    );
  }

  private note(event: ConversationEvent): void {
    this.lastEventAt = Date.now();
    const ms = event.at - this.started;
    this.timeline.push({ ...event, sinceStartMs: ms });
    const turn = this.turns.at(-1);
    if (event.kind === "heard")
      this.turns.push({
        heard: event.text,
        ...(event.command ? { command: event.command } : {}),
        asked: false,
        steps: [],
        said: [],
        interrupted: false,
        at: ms,
      });
    else if (turn && event.kind === "asked") turn.asked = true;
    else if (turn && event.kind === "step") turn.steps.push(event.text);
    else if (turn && event.kind === "speaking") turn.said.push(event.text);
    else if (turn && event.kind === "interrupted") turn.interrupted = true;
    else if (turn && event.kind === "error") turn.error = event.message;
    else if (turn && event.kind === "turn") {
      const { kind: _kind, at: _at, ...numbers } = event;
      turn.numbers = numbers;
    }
    this.wake();
  }

  private wake(): void {
    for (const w of [...this.waiters]) w();
  }

  /** Until something changes, or `ms` passes. */
  private change(ms: number): Promise<void> {
    return new Promise((r) => {
      const done = () => {
        this.waiters.delete(done);
        clearTimeout(timer);
        r();
      };
      const timer = setTimeout(done, ms);
      this.waiters.add(done);
    });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function bytesOf(sound: Sound): Promise<ArrayBuffer> {
  if (typeof sound === "string" || sound instanceof URL) return (await fetch(sound)).arrayBuffer();
  if (sound instanceof Blob) return sound.arrayBuffer();
  if (sound instanceof Uint8Array) return sound.slice().buffer;
  // decodeAudioData takes the buffer for itself: the caller's copy stays usable.
  return sound.slice(0);
}
