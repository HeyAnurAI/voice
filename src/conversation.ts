/**
 * A spoken conversation: listening → (a pause) → working → (the reply, a sentence
 * at a time) → speaking → (it ends, or the person talks over it) → listening. The
 * microphone stays open for the whole conversation, so nothing is pressed twice and
 * the first words of a turn aren't lost to a restart. Hearing and speaking are the
 * engine's (`Engine`); what is said back is the agent's (`Agent`). What was learned
 * on Anur's phone voice mode is kept: the working word said once, the reply said
 * while it is still written, and an interruption that must be loud enough and have
 * words of its own.
 */
import { localCommand, type LocalCommand } from "./local.ts";
import { FILLERS, faster, fillerShown, fillerSpeed, nextFiller } from "./fillers.ts";
import { Heard } from "./heard.ts";
import { TurnTiming, type TurnNumbers } from "./timing.ts";
import {
  closing,
  firstClause,
  interrupts,
  levelShown,
  madeUp,
  ownWords,
  said,
  scrap,
  sentencesIn,
  spokenText,
  words,
} from "./text.ts";
import { replyOf } from "./answer.ts";
import { MID_MS, SURE, turnWait } from "./turn-end.ts";

export type Phase = "listening" | "working" | "speaking";

/** One turn of the conversation, as a transcript shows it. */
export type Message = {
  id: number;
  role: "user" | "agent";
  /** What was said: the agent's grows as its reply is written. */
  text: string;
  /** How much of `text` has been said aloud; all of it for the person's. */
  settled: number;
  /** Over: nothing more will be added. */
  done: boolean;
  /** When it began, in milliseconds since 1970. */
  at: number;
  /** The person talked over it, or stopped it, before it was all said. */
  interrupted?: boolean;
  /** For the agent's: from the person going quiet to the reply's first sound. */
  ms?: number;
  /** The agent couldn't answer, and this says why. */
  error?: boolean;
};

/** Something that happened, for an events log: what, and when (milliseconds since 1970). */
export type ConversationEvent =
  /** The conversation began, or ended: how long it was, and how many replies it said. */
  | { kind: "started"; at: number }
  | { kind: "ended"; ms: number; turns: number; at: number }
  /**
   * A line, as it is acted on. `command` when it was said to the conversation itself ("never
   * mind", "goodbye"), which is never asked of the agent.
   */
  | { kind: "heard"; text: string; command?: LocalCommand; at: number }
  | { kind: "asked"; at: number }
  | { kind: "step"; text: string; at: number }
  /** The agent's first words, `ms` after it was asked. */
  | { kind: "words"; ms: number; at: number }
  /** A sentence starting to be said. */
  | { kind: "speaking"; text: string; at: number }
  | { kind: "interrupted"; at: number }
  | { kind: "stopped"; at: number }
  /** Nothing is being worked on any more: the answer ended, or was stopped. */
  | { kind: "idle"; at: number }
  /** A turn's hearing: how long it took, for how much sound. */
  | { kind: "hearing"; ms: number; audioMs: number; at: number }
  /** A turn, from the person going quiet to the reply's first sound, and its parts. */
  | ({ kind: "turn"; at: number } & TurnNumbers)
  /** The agent couldn't answer: why. What it said is said, and kept as an error message. */
  | { kind: "error"; message: string; at: number };

/** A microphone or speaker the page may use. */
export type AudioDevice = { id: string; label: string };

/**
 * The page's microphones and speakers. Their names are blank until the page may use the
 * microphone (after `start`), as browsers keep them back until then.
 */
export async function audioDevices(): Promise<{
  microphones: AudioDevice[];
  speakers: AudioDevice[];
}> {
  const all = await navigator.mediaDevices.enumerateDevices();
  const of = (kind: MediaDeviceKind) =>
    all.filter((d) => d.kind === kind).map((d) => ({ id: d.deviceId, label: d.label }));
  return { microphones: of("audioinput"), speakers: of("audiooutput") };
}

export type ConversationState = {
  on: boolean;
  phase: Phase;
  /** What the person said this turn, once the turn has ended. */
  heard: string;
  /** The line to show: their words as they come, what is being done, or the reply as it is said. */
  caption: string;
  /** How much of `caption` is settled (said, or heard for sure); the rest is still changing. */
  settled: number;
  /** What the turn is about, as the app names it (`setAbout`): a file, a box. */
  about: string | null;
  muted: boolean;
  /** The microphone is open. Off while the conversation is on, nothing is heard until it is opened again (`setMic`). */
  micOn: boolean;
  /** Every turn so far, the person's and the agent's, the newest last. */
  messages: readonly Message[];
};

/**
 * Where sound is heard and made: in this page, in another process, on a server
 * (`remoteEngine`). Sound goes as 16-bit PCM at 16 kHz, one channel; speech comes back
 * as audio the page can decode (a WAV). Each call takes an options object, so what is
 * added later is an option, never a new argument.
 */
export type Engine = {
  /** What was said; empty when nothing was. */
  hear: (pcm: Int16Array, options: HearOptions) => Promise<string>;
  /**
   * How sure each 32 ms of the open microphone is a voice (0 to 1); null when that can't
   * be told. Without it, loudness decides when someone is speaking.
   */
  listen?: (pcm: Int16Array, options: ListenOptions) => Promise<number[] | null>;
  /** The text as speech; null when it can't be said. */
  speak: (text: string, options: SpeakOptions) => Promise<ArrayBuffer | null>;
  /**
   * How sure it is (0 to 1) that the person has finished, by the sound of the open microphone
   * given to `listen`; null when it can't tell. Without it, a pause's length decides when a
   * turn is over.
   */
  finished?: (options: FinishedOptions) => Promise<number | null>;
};

export type HearOptions = {
  /** The turn that is acted on, not a caption as it is said: hear it as surely as the engine can. */
  turn?: boolean;
};
export type ListenOptions = {
  /** The microphone was just opened: nothing heard before belongs with this. */
  fresh?: boolean;
};
export type FinishedOptions = {
  /** How much of the open microphone, to now, is the turn, in milliseconds. */
  ms: number;
};
export type SpeakOptions = {
  /** Which of the engine's voices, by name; its own first choice when left out. */
  voice?: string;
};

/** What the agent does with a line, as it does it. */
export type ReplyEvent =
  /** Words of the reply, as they are written. */
  | { kind: "text"; text: string }
  /** A step it takes (a tool): words written before it are said now; `label` is shown while it works. */
  | { kind: "step"; label?: string }
  /** It is over. `text` is the whole reply, for an agent that streamed none of it. */
  | { kind: "done"; text?: string }
  /** It couldn't answer: why. That is said to the person, and ends the answer. */
  | { kind: "error"; message: string };

/** One turn of the conversation, as the agent is given it. */
export type Turn = {
  /**
   * Aborts when the answer isn't wanted any more: the person stopped it ("never mind", `cancel`,
   * `stop`), talked over it, or asked something else. Stop the work.
   */
  signal: AbortSignal;
  /** The model the person picked for the agent, by its name; the agent's own default when left out. */
  model?: string;
  /** The effort the person picked ("low" … "max"); the agent's own default when left out. */
  effort?: string;
  /**
   * The conversation so far, this line last: for an agent that keeps no memory of its own. An
   * agent's message cut short (`interrupted`) was heard only up to `settled`.
   */
  messages: readonly Message[];
  /** Which conversation this is: the same for all its turns, another for another's. */
  conversationId: string;
};

/**
 * An answer: the whole of it, or a stream of its words (plain strings are its text), or
 * a stream of events. Said as it comes. A stream that the conversation stops reading
 * early (the person talked over the reply) means only that nothing more is listened to;
 * the work is stopped only through `Turn.signal`.
 */
export type Answer =
  | string
  | Promise<string>
  | AsyncIterable<ReplyEvent | string>
  | Promise<AsyncIterable<ReplyEvent | string>>;

/** What answers a line the person said. */
export type Agent = (line: string, turn: Turn) => Answer;

export type ConversationOptions = {
  engine: Engine;
  agent: Agent;
  /**
   * Lines the app answers itself, at once, without the agent (a command it runs): what to
   * say back, or null to ask the agent.
   */
  shortcut?: (line: string) => string | null | Promise<string | null>;
  /** The words heard, put right: names the app knows that hearing gets wrong (`namesFixed`). */
  correct?: (heard: string) => string;
  /** Each thing that happens: for an events log, analytics, or what the app does alongside. */
  onEvent?: (event: ConversationEvent) => void;
  /** When a turn is over, and whether the person can talk over a reply. */
  turnTaking?: {
    /** How long a pause ends a turn, in milliseconds; 800 by default. */
    pauseMs?: number;
    /** Whether talking over a reply stops it; true by default. */
    interruptions?: boolean;
    /**
     * More of what people say while listening, in any language, beyond `BACKCHANNELS`: said over
     * a reply, alone or together ("mm, I see"), it goes on.
     */
    backchannels?: readonly string[];
  };
  /**
   * Whether what is said to the conversation itself works ("never mind", "say that again",
   * "stop listening", "goodbye"); true by default. False where those words are content.
   */
  commands?: boolean;
  /** Which microphone, by `AudioDevice.id`; the page's own when left out (`setMicrophone`). */
  microphone?: string;
  /** Which speaker, by `AudioDevice.id`, where the browser can choose; its own when left out (`setSpeaker`). */
  speaker?: string;
  /**
   * What is said when an answer takes a moment, so the wait isn't silence: one of these,
   * never the same twice running. False for none. Its own by default (`FILLERS`).
   */
  fillers?: readonly string[] | false;
  /** Which of the engine's voices to speak in (`setVoice`); its own first choice when left out. */
  voice?: string;
  /** What people call the assistant, said around a command: "okay Anur, never mind". */
  name?: string;
  /** Start muted: replies are shown, not said (`setMuted`). */
  muted?: boolean;
  /**
   * Where tap.worklet.js is served from, for a page whose rules allow only its own
   * scripts. Left out, it is made in the page (a blob URL).
   */
  tapUrl?: string | URL;
};

/** How long without sound ends a turn: long enough for a breath, short enough to feel heard. */
const PAUSE_MS = 800;
/** How often the words so far are heard again, for the caption. */
const CAPTION_MS = 450;
/** How often, while a reply is said, the microphone is listened to for the person talking over it. */
const OVER_MS = 500;
/** How long the words heard must stay the same to end a turn, where the sound itself never drops. */
const STILL_MS = 1300;
/** How long the room has been quiet before word of a run is said. */
const NEWS_QUIET_MS = 1500;
/** How long with nothing said before the microphone is switched off. */
const IDLE_OFF_MS = 300_000;
/** Sound with nobody's voice in it for this long ends a turn, however loud it is. */
const VOICELESS_MS = 700;
/** How much of the recording is heard when checking whether the person is talking over a reply. */
const OVER_TAIL_S = 4;
/** The voice while the person may be talking over it, of its full loudness. */
const DUCKED = 0.3;
/** How loud a chime is: under the voice, never startling. */
const CHIME = 0.045;
/** How long after a reply is talked over its rest is still said, if nothing real followed. */
const RESUME_MS = 8000;
/** How soon after the sound drops the engine is asked whether the turn sounds finished. */
const ASK_MS = 80;
/** How much of the microphone before the turn began goes with it when asking. */
const BEFORE_MS = 1500;
const TICK_MS = 40;

export class Conversation {
  private state: ConversationState = {
    on: false,
    phase: "listening",
    heard: "",
    caption: "",
    settled: 0,
    about: null,
    muted: false,
    micOn: false,
    messages: [],
  };
  private readonly tells = new Set<() => void>();
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  /** When the person last said something, or the microphone was opened: quiet since then closes it. */
  private idleAt = 0;
  private ctx: AudioContext | null = null;
  private decodeCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private tick: ReturnType<typeof setInterval> | null = null;

  // The turn being heard.
  private spoke = false;
  private loudFor = 0;
  private lastLoud = 0;
  private recordingSince = 0;
  private floor = 0.008;
  private captioning = false;
  private lastCaption = 0;
  private lastHeard = "";
  /** The turn heard ahead, from the moment the sound dropped (`at`, the last loud moment it follows). */
  private early: { at: number; heard: Promise<string>; text?: string } | null = null;
  /** Whether the turn sounds finished, asked once the sound dropped (`at`); `sure` comes later. */
  private verdict: { at: number; sure?: number | null } | null = null;
  /** Since when the words heard have been the same, the loudest the turn has been, and when it began. */
  private sameSince = 0;
  private peak = 0;
  private spokeAt = 0;
  private turn = 0;

  // The reply being said.
  /** The answer being followed, and how to stop its work. */
  private answer: AbortController | null = null;
  private replyText = "";
  private replyRest = "";
  private replyDone = true;
  private queue: string[] = [];
  private playing: AudioBufferSourceNode | null = null;
  /** The working word being said, apart from any reply. */
  private aside: AudioBufferSourceNode | null = null;
  /** The fillers' sounds (voice-fillers.ts), made as the session starts; null until one is. */
  private fillerSounds: (AudioBuffer | null)[] = [];
  /** This turn's filler, and the one said last, which isn't said again straight after. */
  private filler = 0;
  private lastFiller: number | null = null;
  private speakingTurn = 0;
  private checking = false;
  private lastOverCheck = 0;
  /** When the microphone last had sound in it while a reply was said. */
  private overAt = 0;
  /** When the sound over the reply began, after a quiet: where the person's words start. */
  private overFrom = 0;
  /** What the turn is heard from: after an interruption, its words, not what was said before it. */
  private keepFrom = 0;
  /** When the person's own words were last heard under a reply. */
  private ownAt = 0;
  private workingTimer: ReturnType<typeof setTimeout> | null = null;
  /** Word of runs that ended, waiting to be said: never over the person or a reply. */
  private news: string[] = [];
  /** What Anur's voice goes through: turned down while the person may be talking over it. */
  private out: GainNode | null = null;
  /** The reply last said, for "say that again". */
  private lastSaid = "";
  /** What was left of a reply when it was talked over: said after all if nothing real followed. */
  private cut: { rest: string[]; at: number } | null = null;

  /** The microphone's sound on its way to the voice detector, and what is waiting to go. */
  private tap: AudioWorkletNode | null = null;
  private tapSource: MediaStreamAudioSourceNode | null = null;
  private tapReady: Promise<void> | null = null;
  private waiting: { sound: Float32Array; at: number }[] = [];
  private asking = false;
  private fresh = true;
  private readonly heardBy = new Heard();

  /** Something is being typed in the bar. */
  private typing = false;
  /** While it works: whether the person has spoken, and when they last were. */
  private overWork = { spoke: false, at: 0, checking: false };

  /** Sentences' sounds, being made or made, until each is said. */
  private readonly sounds = new Map<string, Promise<AudioBuffer | null>>();
  /** Words of this reply were said before a step of it ran. */
  private saidAhead = false;
  /** Where this turn's time went: one line in the console when its answer starts. */
  private readonly timing = new TurnTiming();
  /** When voice mode came on, and the replies it has spoken since, for its usage events. */
  private voiceSince: number | null = null;
  private replies = 0;

  /** This conversation, for the agent: the same across its turns. */
  readonly id: string;
  private fillers: readonly string[];
  /** When the agent was asked, and whether its first words are still to come. */
  private askedAt = 0;
  private firstWords = false;
  private mic: string | undefined;
  private sink: string | undefined;
  /** The agent's message being said, by id; null between replies. */
  private agentMsg: number | null = null;
  private nextMsg = 1;
  /** The agent's voice, for its meter. */
  private agentMeter: AnalyserNode | null = null;
  private agentLevel = 0;
  private readonly agentMeters = new Set<(level: number) => void>();

  constructor(private readonly o: ConversationOptions) {
    this.id =
      globalThis.crypto?.randomUUID?.() ??
      `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    this.fillers = o.fillers === false ? [] : (o.fillers ?? FILLERS);
    this.mic = o.microphone;
    this.sink = o.speaker;
    this.voice = o.voice;
    this.state = { ...this.state, muted: o.muted === true };
  }

  /** The state now: a new object each time it changes, so it can be compared by identity. */
  get = (): ConversationState => this.state;
  /** Told whenever the state changes; gives back a way to stop being told. */
  subscribe = (tell: () => void): (() => void) => {
    this.tells.add(tell);
    return () => {
      this.tells.delete(tell);
    };
  };
  /** The mic's level for the meter, apart from the state: it changes many times a second. */
  private meter = 0;
  private readonly meters = new Set<(level: number) => void>();
  onLevel = (tell: (level: number) => void) => {
    this.meters.add(tell);
    tell(this.meter);
    return () => {
      this.meters.delete(tell);
    };
  };
  private meterTo(level: number) {
    if (level === this.meter) return;
    this.meter = level;
    for (const tell of this.meters) tell(level);
  }

  private set(next: Partial<ConversationState>) {
    // Nothing new: no update, so nothing is drawn again for it.
    if (
      (Object.keys(next) as (keyof ConversationState)[]).every((k) =>
        Object.is(this.state[k], next[k]),
      )
    )
      return;
    this.state = { ...this.state, ...next };
    // The reply being said is the agent's message: its words and how far along they are.
    const id = this.agentMsg;
    if (id !== null && this.state.phase === "speaking" && ("caption" in next || "settled" in next))
      this.state = {
        ...this.state,
        messages: this.state.messages.map((m) =>
          m.id === id ? { ...m, text: this.state.caption, settled: this.state.settled } : m,
        ),
      };
    for (const tell of this.tells) tell();
  }

  /** What the turn is about, as the app names it; cleared as each turn ends. */
  setAbout(about: string | null): void {
    if (this.state.on) this.set({ about });
  }

  /** The agent's voice level (0 to 1), for a meter, as it changes; gives back a way to stop. */
  onAgentLevel = (tell: (level: number) => void): (() => void) => {
    this.agentMeters.add(tell);
    tell(this.agentLevel);
    return () => {
      this.agentMeters.delete(tell);
    };
  };

  private readonly listeners = new Set<(event: ConversationEvent) => void>();
  /**
   * Told of each event, as the `onEvent` option is: for what is added to a conversation the app
   * already made (devtools). Gives back a way to stop being told.
   */
  onEvent = (tell: (event: ConversationEvent) => void): (() => void) => {
    this.listeners.add(tell);
    return () => {
      this.listeners.delete(tell);
    };
  };

  private event(e: ConversationEvent): void {
    this.o.onEvent?.(e);
    for (const tell of this.listeners) {
      // What only watches never stops the conversation.
      try {
        tell(e);
      } catch (error) {
        console.error(error);
      }
    }
  }

  private addMessage(role: Message["role"], text: string): number {
    const id = this.nextMsg++;
    const done = role === "user";
    const m: Message = { id, role, text, settled: done ? text.length : 0, done, at: Date.now() };
    this.set({ messages: [...this.state.messages, m] });
    return id;
  }

  private patchMessage(id: number | null, patch: Partial<Message>): void {
    if (id === null) return;
    this.set({
      messages: this.state.messages.map((m) => (m.id === id ? { ...m, ...patch } : m)),
    });
  }

  /** The agent's message, over: all said, or cut short. */
  private closeAgent(interrupted: boolean): void {
    const id = this.agentMsg;
    this.agentMsg = null;
    if (id === null) return;
    const m = this.state.messages.find((x) => x.id === id);
    if (!m) return;
    if (interrupted) this.patchMessage(id, { done: true, interrupted: true });
    else
      this.patchMessage(id, {
        done: true,
        text: this.replyText || m.text,
        settled: (this.replyText || m.text).length,
      });
  }

  /** Use this microphone, by `AudioDevice.id` (none for the page's own): switched now if it is open. */
  async setMicrophone(id: string | undefined): Promise<void> {
    if (id === this.mic) return;
    this.mic = id;
    if (!this.state.on || !this.state.micOn) return;
    this.closeMic();
    await this.openMic();
  }

  /** Speak through this speaker, by `AudioDevice.id` (none for the page's own), where the browser can. */
  async setSpeaker(id: string | undefined): Promise<void> {
    this.sink = id;
    await this.applySink();
  }

  private async applySink(): Promise<void> {
    const ctx = this.ctx as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    await ctx?.setSinkId?.(this.sink ?? "").catch(() => undefined);
  }

  /** What is said while an answer takes a moment; false for none. */
  setFillers(fillers: readonly string[] | false): void {
    this.fillers = fillers === false ? [] : fillers;
    this.lastFiller = null;
    if (this.state.on) void this.makeFillers();
  }

  /** Something to say in the next quiet moment, never over the person or a reply: a run that ended. */
  announce(line: string): void {
    if (this.state.on && line) this.news.push(line);
  }

  /** Starting, while the microphone is asked for: a second start waits on the first. */
  private starting: Promise<void> | null = null;
  /** Which start this is: `stop` moves it on, so a start it overtook leaves nothing running. */
  private run = 0;
  /** The microphone being opened: opening it twice opens it once. */
  private opening: Promise<void> | null = null;

  start(): Promise<void> {
    if (this.state.on) return Promise.resolve();
    this.starting ??= this.begin().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async begin(): Promise<void> {
    const run = ++this.run;
    this.ctx = new AudioContext();
    this.decodeCtx = new AudioContext({ sampleRate: 16_000 });
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.out = this.ctx.createGain();
    this.out.connect(this.ctx.destination);
    this.agentMeter = this.ctx.createAnalyser();
    this.agentMeter.fftSize = 1024;
    this.out.connect(this.agentMeter);
    try {
      await this.applySink();
      await this.openMic();
    } catch (e) {
      // No microphone (refused, or none there): nothing of this start is left running.
      if (run === this.run) this.stop();
      throw e;
    }
    // Stopped while the microphone was asked for: that stop has cleared everything.
    if (run !== this.run) return;
    this.tick = setInterval(() => {
      this.onTick();
    }, TICK_MS);
    this.voiceSince = performance.now();
    this.replies = 0;
    this.event({ kind: "started", at: Date.now() });
    this.set({
      on: true,
      phase: "listening",
      heard: "",
      caption: "",
      settled: 0,
      about: null,
      micOn: true,
    });
    void this.makeFillers();
  }

  /** The microphone opened, and a fresh recording begun on it. */
  private openMic(): Promise<void> {
    this.opening ??= this.openMicNow().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private micEpoch = 0;

  private async openMicNow(): Promise<void> {
    const run = this.run;
    const epoch = this.micEpoch;
    const stream = await navigator.mediaDevices.getUserMedia({
      // The microphone doesn't turn itself up in the quiet: that made a silence sound like speech.
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
        ...(this.mic ? { deviceId: { exact: this.mic } } : {}),
      },
    });
    // Stopped, or the microphone closed, while it was asked for: it is let go of at once.
    if (run !== this.run || epoch !== this.micEpoch || !this.ctx || !this.analyser) {
      for (const t of stream.getTracks()) t.stop();
      return;
    }
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = stream;
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);
    this.idleAt = performance.now();
    this.record();
    void this.openTap();
  }

  /** The open microphone given to the voice detector as it comes. Without it, loudness decides. */
  private async openTap(): Promise<void> {
    const ctx = this.decodeCtx;
    const stream = this.stream;
    if (!ctx || !stream || !this.o.engine.listen) return;
    try {
      this.tapReady ??= ctx.audioWorklet.addModule(String(this.o.tapUrl ?? tapBlob()));
      await this.tapReady;
      if (this.stream !== stream) return;
      this.tapSource = ctx.createMediaStreamSource(stream);
      this.tap = new AudioWorkletNode(ctx, "voice-tap", { numberOfOutputs: 0 });
      this.fresh = true;
      this.waiting = [];
      this.tap.port.onmessage = (e: MessageEvent<Float32Array>) => {
        this.waiting.push({ sound: e.data, at: performance.now() });
        if (this.waiting.length >= 3) void this.askVoice();
      };
      this.tapSource.connect(this.tap);
    } catch {
      this.tapReady = null;
    }
  }

  private async askVoice(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    // At most two seconds of it: after a longer stall, the newest sound is what matters.
    const frames = this.waiting.splice(0).slice(-64);
    const pcm = new Int16Array(frames.length * 512);
    frames.forEach(({ sound }, n) => {
      pcm.set(pcm16(sound), n * 512);
    });
    const fresh = this.fresh;
    this.fresh = false;
    const sure = (await this.o.engine.listen?.(pcm, { fresh }).catch(() => null)) ?? null;
    this.asking = false;
    if (sure)
      this.heardBy.add(
        frames.map((f) => f.at),
        sure,
        performance.now(),
      );
  }

  /** The microphone let go of, so nothing is heard and the system shows it is off. */
  private closeMic(): void {
    // A microphone still being opened finds it closed, and lets go of what it got.
    this.micEpoch += 1;
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.source?.disconnect();
    this.tapSource?.disconnect();
    if (this.tap) this.tap.port.onmessage = null;
    this.tap = this.tapSource = null;
    this.waiting = [];
    this.heardBy.clear();
    this.stream = this.source = this.recorder = null;
    this.chunks = [];
    this.spoke = false;
    this.early = null;
    this.verdict = null;
  }

  /**
   * The microphone off or on, voice mode staying: to talk to someone else with the map
   * open. Anur still says what it has to (a run that ended); it just doesn't listen.
   */
  async setMic(on: boolean): Promise<void> {
    if (!this.state.on || on === this.state.micOn) return;
    if (on) {
      await this.openMic();
      this.chime("mic-on");
      this.set({ micOn: true, heard: "", caption: "", settled: 0 });
      return;
    }
    this.chime("mic-off");
    this.closeMic();
    this.set({ micOn: false, heard: "", caption: "", settled: 0 });
    this.meterTo(0);
  }

  stop(): void {
    // Any start or microphone still being asked for finds it stopped, and lets go of what it got.
    this.run += 1;
    this.news = [];
    // Its question still being answered: that work ends with the conversation. Left running,
    // a conversation started again would wait behind it.
    if (this.state.on && !this.replyDone) this.answer?.abort();
    this.answer = null;
    this.closeAgent(true);
    // Nothing of this conversation's answer is left for the next one to say.
    this.replyDone = true;
    this.replyText = this.replyRest = "";
    this.queue = [];
    this.saidAhead = false;
    this.speakingTurn += 1;
    this.turn += 1;
    this.hush();
    if (this.tick) clearInterval(this.tick);
    if (this.workingTimer) clearTimeout(this.workingTimer);
    this.closeMic();
    void this.ctx?.close();
    void this.decodeCtx?.close();
    this.ctx = this.decodeCtx = this.analyser = this.out = this.agentMeter = null;
    this.tapReady = null;
    this.cut = null;
    this.tick = null;
    this.event({ kind: "idle", at: Date.now() });
    if (this.voiceSince !== null)
      this.event({
        kind: "ended",
        ms: Math.round(performance.now() - this.voiceSince),
        turns: this.replies,
        at: Date.now(),
      });
    this.voiceSince = null;
    this.set({ on: false, micOn: false, heard: "", caption: "", settled: 0, about: null });
    this.meterTo(0);
  }

  /** Muted, replies are shown and not said. */
  setMuted(muted: boolean): void {
    if (muted === this.state.muted) return;
    this.set({ muted });
    // Muted mid-reply: it stops talking, and the words stay on screen.
    if (muted && this.state.phase === "speaking") this.endSpeaking();
  }

  /** A fresh recording on the open microphone: what is heard from here is the next turn. */
  private record(): void {
    if (!this.stream) return;
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(this.stream);
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    recorder.start(200);
    this.recorder = recorder;
    this.chunks = chunks;
    this.recordingSince = performance.now();
    this.keepFrom = 0;
    this.spoke = false;
    this.loudFor = 0;
    this.lastHeard = "";
    this.peak = 0;
    this.sameSince = performance.now();
  }

  /** What the recording holds so far, as words. */
  private async hear(turn = false, /** Only the last seconds of it. */ tail = 0): Promise<string> {
    const recorder = this.recorder;
    if (!recorder || !this.decodeCtx || !this.chunks.length) return "";
    try {
      const sound = await this.decodeCtx.decodeAudioData(
        await new Blob(this.chunks, { type: recorder.mimeType }).arrayBuffer(),
      );
      const all = sound.getChannelData(0);
      // Counted back from the recording's end: a stream an app made records nothing while
      // nothing plays into it, so its recording is shorter than the time that passed.
      const back =
        this.keepFrom > this.recordingSince
          ? Math.round(((performance.now() - this.keepFrom) / 1000) * sound.sampleRate)
          : all.length;
      const f = all.subarray(Math.max(0, all.length - (tail ? tail * sound.sampleRate : back)));
      const from = performance.now();
      const heard = (await this.o.engine.hear(pcm16(f), { turn })).trim();
      if (turn) {
        const ms = Math.round(performance.now() - from);
        const audioMs = Math.round((f.length / sound.sampleRate) * 1000);
        console.info(
          `[voice] ${(audioMs / 1000).toFixed(1)}s of sound heard in ${(ms / 1000).toFixed(1)}s`,
        );
        this.event({ kind: "hearing", ms, audioMs, at: Date.now() });
      }
      // A name misheard is put right by what the app knows.
      return this.o.correct ? this.o.correct(heard) : heard;
    } catch {
      // A recording too short to decode yet.
      return "";
    }
  }

  private level(a: AnalyserNode | null = this.analyser): number {
    if (!a) return 0;
    const buf = new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const x of buf) sum += x * x;
    return Math.sqrt(sum / buf.length);
  }

  private onTick(): void {
    const level = this.level();
    const now = performance.now();
    const shown = levelShown(level, this.meter);
    if (shown !== null) this.meterTo(shown);
    const agent = levelShown(this.level(this.agentMeter), this.agentLevel);
    if (agent !== null) {
      this.agentLevel = agent;
      for (const tell of this.agentMeters) tell(agent);
    }
    if (this.state.phase === "listening") this.listenTick(level, now);
    else if (this.state.phase === "speaking") this.speakTick(level, now);
    else this.workTick(level, now);
  }

  /**
   * While it works, only "stop" and "never mind" are listened for: it understood wrong, and
   * the person says so. Anything else said then is not a new request.
   */
  private workTick(level: number, now: number): void {
    if (!this.state.micOn || this.overWork.checking) return;
    const voice = this.heardBy.answering(now)
      ? this.heardBy.voiceWithin(now, 200)
      : level > Math.max(0.01, this.floor * 2.2);
    if (voice) this.overWork = { spoke: true, at: now, checking: false };
    if (!this.overWork.spoke || now - this.overWork.at < 500) return;
    this.overWork = { spoke: false, at: 0, checking: true };
    const turn = this.turn;
    void this.hear(true, OVER_TAIL_S).then((heard) => {
      this.overWork.checking = false;
      if (turn !== this.turn || this.state.phase !== "working") return;
      if (this.o.commands !== false && localCommand(heard, this.o.name) === "quiet") this.cancel();
    });
  }

  private listenTick(level: number, now: number): void {
    // A run ended: said in a quiet moment, when nobody is mid-sentence and no answer is on its way.
    if (this.news.length && !this.spoke && this.replyDone && now - this.lastLoud > NEWS_QUIET_MS) {
      const said = this.news.splice(0).join(" ");
      this.turn += 1;
      this.set({ heard: "", about: null });
      this.reply(said, true);
      return;
    }
    if (!this.state.micOn || this.typing) return;
    // Nobody has spoken for a while: the microphone is let go of, not left open on the room.
    if (!this.spoke && this.replyDone && now - this.idleAt > IDLE_OFF_MS) {
      this.chime("mic-off");
      this.closeMic();
      this.set({ micOn: false, heard: "", caption: "", settled: 0 });
      this.meterTo(0);
      return;
    }
    // The room's own hum: followed down at once and up slowly, so a fan, or a microphone
    // that turns itself up in the quiet, doesn't pass for a voice that never stops.
    if (level < this.floor) this.floor = this.floor * 0.5 + level * 0.5;
    else if (level < this.floor * 4) this.floor += (level - this.floor) * 0.004;
    this.peak = Math.max(this.peak, level);
    const sound = level > Math.max(0.01, this.floor * 2.2);
    const told = this.heardBy.answering(now);
    // A turn begins with a voice, where the detector can say, and with loudness where it can't
    // yet. Once begun, the sound dropping is the pause, told at once; a quiet voice keeps it
    // going, and sound that is nobody's (a fan, music) doesn't.
    const loud = !this.spoke
      ? told
        ? this.heardBy.begun(now)
        : sound
      : // Its answers come late while words are heard: its last word on the sound stands a while.
        this.heardBy.answering(now, 3000)
        ? (sound && this.heardBy.voiceless(this.spokeAt) < VOICELESS_MS) ||
          this.heardBy.voiceWithin(now, 200)
        : sound;
    if (loud) {
      this.loudFor += TICK_MS;
      this.lastLoud = now;
      if (this.loudFor >= 120 && !this.spoke) {
        this.spoke = true;
        this.spokeAt = now;
      }
    } else if (!this.spoke) this.loudFor = 0;
    if (!this.spoke) {
      // Sound that never rose clear of the hum may still be words: listened to, now and then.
      if (
        !told &&
        !this.captioning &&
        now - this.lastCaption > 2000 &&
        this.peak > this.floor * 1.5
      ) {
        this.captioning = true;
        this.lastCaption = now;
        const turn = this.turn;
        void this.hear().then((text) => {
          this.captioning = false;
          if (turn !== this.turn || this.state.phase !== "listening" || this.spoke) return;
          if (said(text).length) {
            this.spoke = true;
            this.spokeAt = performance.now();
            this.lastLoud = performance.now();
          }
        });
      }
      // Long quiet: start the recording over, so a turn doesn't begin with a minute of nothing.
      if (now - this.recordingSince > 12_000 && !this.captioning) this.record();
      return;
    }
    // The sound has dropped: the turn's hearing starts now, so that if this is the pause it is
    // mostly done by the time the pause is long enough to act on; at once where it sounds
    // finished, as the turn may end as soon as it is heard. If they go on, it is dropped.
    const verdict = this.verdict?.at === this.lastLoud ? this.verdict.sure : undefined;
    const soundsFinished = verdict != null && verdict >= SURE;
    if ((now - this.lastLoud > 250 || soundsFinished) && this.early?.at !== this.lastLoud) {
      const at = this.lastLoud;
      const turn = this.turn;
      const heard = this.hear(true);
      const early: { at: number; heard: Promise<string>; text?: string } = { at, heard };
      this.early = early;
      // The surer words, as soon as they are known: whether the line is whole is judged on them.
      void heard.then((text) => {
        early.text = text;
        if (turn !== this.turn || this.early?.at !== at || !text) return;
        if (words(text).join(" ") !== words(this.lastHeard).join(" "))
          this.sameSince = performance.now();
        this.lastHeard = text;
        this.set({ caption: text, settled: text.length });
      });
    }
    // Whether they've finished, by the sound of it: the voice falls at the end of a question and
    // hangs mid-thought. Asked once the sound drops; the pause decides until it answers.
    const finished = this.o.engine.finished;
    if (finished && now - this.lastLoud > ASK_MS && this.verdict?.at !== this.lastLoud) {
      const verdict: { at: number; sure?: number | null } = { at: this.lastLoud };
      this.verdict = verdict;
      void finished({ ms: now - this.spokeAt + BEFORE_MS })
        .catch(() => null)
        .then((sure) => {
          verdict.sure = sure;
        });
    }
    // The turn ends at a pause in the sound, at once where it sounds finished, later mid-thought
    // ("tell me more about…"); or when the words have stopped changing, which holds in a noisy
    // room where the sound never drops; or after half a minute, whatever is heard.
    const still = this.lastHeard !== "" && now - this.sameSince > STILL_MS;
    const wait = turnWait({
      pauseMs: this.o.turnTaking?.pauseMs ?? PAUSE_MS,
      heard: this.lastHeard,
      // The turn's own hearing, to its pause: captions may not have the last words yet.
      heardAll: this.early?.at === this.lastLoud && this.early.text !== undefined,
      sure: this.verdict?.at === this.lastLoud ? this.verdict.sure : undefined,
    });
    if (
      now - this.lastLoud > wait ||
      (still && now - this.lastLoud > wait) ||
      (still && now - this.sameSince > STILL_MS + MID_MS) ||
      now - this.spokeAt > 30_000
    ) {
      void this.endTurn();
      return;
    }
    // No captions once the sound has dropped: nothing new is being said, and they slow the turn's hearing.
    if (!this.captioning && now - this.lastLoud < 250 && now - this.lastCaption > CAPTION_MS) {
      this.captioning = true;
      this.lastCaption = now;
      const turn = this.turn;
      void this.hear().then((text) => {
        this.captioning = false;
        if (turn !== this.turn || this.state.phase !== "listening" || !text) return;
        // Heard again as more is said: only the words two hearings agree on show as settled.
        const before = this.lastHeard.split(" ");
        const after = text.split(" ");
        let same = 0;
        while (
          same < after.length - 1 &&
          before[same]?.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") ===
            after[same]?.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
        )
          same += 1;
        if (words(text).join(" ") !== words(this.lastHeard).join(" "))
          this.sameSince = performance.now();
        this.lastHeard = text;
        this.set({ caption: text, settled: after.slice(0, same).join(" ").length, heard: "" });
      });
    }
  }

  /** The pause came: what was said is acted on, and the microphone goes on listening. */
  private async endTurn(): Promise<void> {
    const turn = ++this.turn;
    this.timing.begin();
    // The detector's word stands for 200 ms: the quiet began with the voice's last sound, not after that.
    const voice = this.heardBy.lastVoice;
    this.timing.mark(
      "quiet",
      this.lastLoud - voice < 250 ? Math.min(voice, this.lastLoud) : this.lastLoud,
    );
    this.timing.mark("ended", performance.now());
    this.set({ phase: "working" });
    const early = this.early;
    this.early = null;
    this.verdict = null;
    let line = early && early.at === this.lastLoud ? await early.heard : await this.hear(true);
    // "Thank you." out of a murmur: the other hearing is asked, and no words there is nothing said.
    if (madeUp(line) && !said(this.lastHeard).length && !said(await this.hear()).length) line = "";
    this.record();
    if (turn !== this.turn) return;
    // A cough or an "um" is not a message. "Yes" is: it may be the answer to what was just asked.
    if (!said(line).length || scrap(line)) {
      // The reply was stopped for what turned out to be nothing (a cough, an "mm"): its rest is said after all.
      const cut = this.cut;
      this.cut = null;
      if (cut && performance.now() - cut.at < RESUME_MS) {
        this.reply(cut.rest.join(" "), true);
        return;
      }
      this.set({ phase: "listening", caption: "", settled: 0 });
      return;
    }
    this.cut = null;
    await this.act(line, turn);
  }

  /** A line typed into the bar: acted on as a spoken one is, and answered the same way. */
  async send(text: string): Promise<void> {
    const typed = text.trim();
    if (!this.state.on || !typed || this.state.phase !== "listening") return;
    const turn = ++this.turn;
    this.typing = false;
    this.timing.begin();
    this.timing.mark("ended", performance.now());
    this.set({ phase: "working" });
    this.record();
    await this.act(typed, turn);
  }

  /** Something is being typed: what the microphone hears meanwhile is not a turn. */
  setTyping(typing: boolean): void {
    if (typing === this.typing) return;
    this.typing = typing;
    if (!typing || this.state.phase !== "listening") return;
    this.record();
    this.set({ heard: "", caption: "", settled: 0 });
  }

  /**
   * Stop what was asked: the agent's turn ends, nothing more is said, and the bar listens
   * again. What it already changed on the map stays, and is undone as any change is.
   */
  cancel(): void {
    if (!this.state.on || this.state.phase === "listening") return;
    this.turn += 1;
    this.speakingTurn += 1;
    if (this.workingTimer) clearTimeout(this.workingTimer);
    try {
      this.aside?.stop();
    } catch {
      // Already ended.
    }
    this.aside = null;
    this.hush();
    this.queue = [];
    this.cut = null;
    this.closeAgent(true);
    this.event({ kind: "stopped", at: Date.now() });
    // Not yet answered: its work is stopped.
    if (!this.replyDone) this.answer?.abort();
    this.answer = null;
    this.replyDone = true;
    this.event({ kind: "idle", at: Date.now() });
    this.idleAt = performance.now();
    this.record();
    this.set({ phase: "listening", heard: "", caption: "", settled: 0, about: null });
  }

  private async act(line: string, turn: number): Promise<void> {
    this.timing.mark("heard", performance.now());
    this.idleAt = performance.now();
    this.addMessage("user", line);
    // Said to the session itself: done here, at once, and never a question for an agent.
    const local = this.o.commands === false ? null : localCommand(line, this.o.name);
    this.event({ kind: "heard", text: line, ...(local ? { command: local } : {}), at: Date.now() });
    if (local === "repeat") {
      this.set({ heard: line, caption: "", settled: 0 });
      this.reply(this.lastSaid || "I haven't said anything yet.", true);
      return;
    }
    if (local === "quiet") {
      this.set({ phase: "listening", heard: "", caption: "", settled: 0, about: null });
      return;
    }
    if (local === "mic-off") {
      this.chime("mic-off");
      this.closeMic();
      this.set({ phase: "listening", micOn: false, heard: "", caption: "", settled: 0 });
      this.meterTo(0);
      return;
    }
    if (local === "end") {
      this.stop();
      return;
    }
    this.chime("heard");
    this.idleAt = performance.now();
    this.set({ heard: line, caption: "", settled: 0, about: null });
    // Heard, and something is being done: said once if the answer isn't there in a moment.
    // Not the words said last time: the same ones after every question wear.
    const filling = this.fillers.length > 0;
    if (filling) {
      this.filler = nextFiller(this.lastFiller, this.fillers.length);
      this.workingTimer = setTimeout(() => {
        if (turn === this.turn && this.state.phase === "working") {
          if (!this.state.caption) this.set({ caption: fillerShown(this.fillerText()) });
          if (!this.state.muted) this.sayFiller();
        }
      }, 1200);
    }
    // What the app answers at once, without the agent.
    const shortcut = this.o.shortcut
      ? await Promise.resolve()
          .then(() => this.o.shortcut?.(line) ?? null)
          .catch(() => null)
      : null;
    if (turn !== this.turn) return;
    if (shortcut !== null) {
      this.reply(shortcut, true);
      return;
    }
    this.answer?.abort();
    const answer = new AbortController();
    this.answer = answer;
    this.saidAhead = false;
    this.replyText = this.replyRest = "";
    this.replyDone = false;
    const stream = replyOf(() =>
      this.o.agent(line, {
        signal: answer.signal,
        messages: this.state.messages,
        conversationId: this.id,
      }),
    );
    this.timing.mark("asked", performance.now());
    this.askedAt = performance.now();
    this.firstWords = true;
    this.event({ kind: "asked", at: Date.now() });
    if (filling) this.set({ caption: fillerShown(this.fillerText()) });
    void this.follow(stream, answer);
  }

  /** The agent's answer as it comes: its steps, its words as they are written, its end. */
  private async follow(
    stream: Promise<AsyncIterable<ReplyEvent>>,
    answer: AbortController,
  ): Promise<void> {
    // Talked over, stopped, or a new line asked: what this answer says from here isn't said.
    const gone = () => this.answer !== answer || this.replyDone || !this.state.on;
    let ended = false;
    try {
      for await (const e of await stream) {
        if (gone()) return;
        if (e.kind === "done") {
          this.ended(e.text);
          ended = true;
          return;
        }
        if (e.kind === "error") {
          this.failed(e.message);
          return;
        }
        this.replyEvent(e);
      }
    } catch (e) {
      if (!gone()) {
        this.failed(e instanceof Error ? e.message : String(e));
        return;
      }
    }
    // The stream ended without saying so: it is over all the same.
    if (!ended && !gone()) this.ended();
  }

  /** The agent couldn't answer: why, said and kept, rather than silence. */
  private failed(message: string): void {
    this.event({ kind: "error", message, at: Date.now() });
    this.replyText = this.replyRest = "";
    this.saidAhead = false;
    this.ended(`The agent couldn't answer: ${message}`);
    this.patchMessage(this.agentMsg, { error: true });
  }

  /** The answer is over: what wasn't said as it was written is said now. */
  private ended(all?: string): void {
    const left = this.replyText ? this.replyRest : (all ?? this.replyRest);
    this.replyRest = "";
    this.replyDone = true;
    this.answer = null;
    // What it was doing was said before the step: its closing "Done." adds nothing to hear.
    this.sayMore(this.saidAhead && closing(left) ? "" : left, true);
  }

  private replyEvent(e: Exclude<ReplyEvent, { kind: "done" } | { kind: "error" }>): void {
    if (e.kind === "step") this.event({ kind: "step", text: e.label ?? "", at: Date.now() });
    else if (this.firstWords && e.text.trim()) {
      this.firstWords = false;
      this.event({
        kind: "words",
        ms: Math.round(performance.now() - this.askedAt),
        at: Date.now(),
      });
    }
    if (e.kind === "step") {
      this.timing.mark("tool", performance.now());
      // Words written before a step are whole: said now, not when the step is over.
      const before = spokenText(this.replyRest).trim();
      if (before) {
        this.replyRest = "";
        this.saidAhead = true;
        this.sayMore(before, false);
        return;
      }
      if (this.state.phase === "working" && e.label) this.set({ caption: e.label });
      return;
    }
    this.timing.mark("text", performance.now());
    this.replyRest += e.text;
    // After words said ahead of a step, a closing "Done." is not a sentence to say.
    if (this.saidAhead && closing(this.replyRest)) return;
    const { whole, rest } = sentencesIn(spokenText(this.replyRest));
    if (!whole.length) {
      // Nothing of the reply said yet: its first clause goes now, not when its sentence ends.
      const early = this.replyText || this.queue.length ? null : firstClause(rest);
      if (!early) return;
      this.replyRest = early.rest;
      this.sayMore(early.clause, false);
      return;
    }
    this.replyRest = rest;
    this.sayMore(whole.join(" "), false);
  }

  private voice: string | undefined;
  /** Speak in this voice, of the engine's; its own first choice when none. */
  setVoice(voice: string | undefined): void {
    if (voice === this.voice) return;
    this.voice = voice;
    // Sounds made in the old voice aren't said in the new one.
    this.sounds.clear();
    if (this.state.on) void this.makeFillers();
  }
  private speakAs(): SpeakOptions {
    return this.voice ? { voice: this.voice } : {};
  }

  /** This turn's filler, by its words. */
  private fillerText(): string {
    return this.fillers[this.filler] ?? this.fillers[0] ?? "";
  }

  /**
   * The fillers' sounds, made one after another as the conversation starts, so saying one
   * doesn't wait on the voice: made on the spot it came a second after its words showed.
   */
  private async makeFillers(): Promise<void> {
    const ctx = this.ctx;
    this.fillerSounds = this.fillers.map(() => null);
    for (const [i, text] of this.fillers.entries()) {
      if (!ctx || this.ctx !== ctx) return;
      const wav = await this.o.engine.speak(text, this.speakAs()).catch(() => null);
      if (!wav || this.ctx !== ctx) continue;
      let sound = await ctx.decodeAudioData(wav).catch(() => null);
      const speed = fillerSpeed(text);
      if (sound && speed !== 1) {
        const quick = faster(sound.getChannelData(0), speed, sound.sampleRate);
        sound = ctx.createBuffer(1, quick.length, sound.sampleRate);
        sound.getChannelData(0).set(quick);
      }
      this.fillerSounds[i] = sound;
    }
  }

  /** This turn's filler, said at once; nothing when its sound isn't made yet. */
  private sayFiller(): void {
    const ctx = this.ctx;
    const sound = this.fillerSounds[this.filler];
    if (!ctx || !sound) return;
    this.lastFiller = this.filler;
    const node = ctx.createBufferSource();
    node.buffer = sound;
    node.connect(ctx.destination);
    node.onended = () => {
      if (this.aside === node) this.aside = null;
    };
    this.aside = node;
    node.start();
  }

  /** More of the reply to say; `last` when nothing follows it. */
  private sayMore(text: string, last: boolean): void {
    const clean = spokenText(text);
    if (clean) {
      this.replyText += `${this.replyText ? " " : ""}${clean}`;
      const cut = sentencesIn(`${clean} `);
      // All of it is said, a sentence at a time: the person talks over it to stop it.
      const more = [...cut.whole, ...(cut.rest.trim() ? [cut.rest.trim()] : [])];
      this.queue.push(...more);
      if (more.length) this.timing.mark("sentence", performance.now());
      if (this.playing && more[0] && this.queue[0] === more[0]) void this.soundFor(more[0]);
    }
    // Nothing to say and nothing coming: the floor goes straight back.
    if (!clean && last && !this.replyText) {
      this.endSpeaking();
      return;
    }
    if (this.state.phase !== "speaking") this.beginSpeaking();
  }

  /** A whole reply at once: what an action came to. */
  private reply(text: string, done: boolean): void {
    this.replyText = "";
    this.replyRest = "";
    this.replyDone = done;
    this.sayMore(text, done);
  }

  private beginSpeaking(): void {
    if (this.workingTimer) clearTimeout(this.workingTimer);
    // A filler isn't said over the answer.
    try {
      this.aside?.stop();
    } catch {
      // Already ended.
    }
    this.aside = null;
    const turn = ++this.speakingTurn;
    if (this.agentMsg === null) this.agentMsg = this.addMessage("agent", "");
    this.set({ phase: "speaking", caption: this.replyText, settled: 0 });
    // What the microphone hears from here is either the reply leaking back, or the person talking over it.
    this.record();
    void this.drain(turn);
  }

  private async drain(turn: number): Promise<void> {
    let said = 0;
    while (turn === this.speakingTurn && this.state.phase === "speaking") {
      const next = this.queue.shift();
      if (next === undefined) {
        if (this.replyDone) break;
        await new Promise((r) => setTimeout(r, 60));
        continue;
      }
      const from = said;
      said += next.length + 1;
      if (this.state.muted) {
        // Not said aloud: shown, for about as long as it takes to read.
        this.set({ caption: this.replyText, settled: said });
        await new Promise((r) => setTimeout(r, Math.min(2500, 350 + next.length * 28)));
        continue;
      }
      await this.play(next, turn, true, (part) => {
        this.set({ caption: this.replyText, settled: Math.round(from + next.length * part) });
      });
    }
    if (turn === this.speakingTurn && this.state.phase === "speaking") this.endSpeaking();
  }

  /** A sentence's sound, made once: asked for ahead of its turn, it is ready when that comes. */
  private soundFor(text: string): Promise<AudioBuffer | null> {
    const made = this.sounds.get(text);
    if (made) return made;
    const ctx = this.ctx;
    const from = performance.now();
    const making = this.o.engine
      .speak(text.slice(0, 600), this.speakAs())
      .then((wav) => {
        console.info(
          `[voice] sound for ${String(text.length)} letters made in ${((performance.now() - from) / 1000).toFixed(1)}s`,
        );
        if (!wav || !ctx) return null;
        return ctx.decodeAudioData(wav);
      })
      .catch(() => null);
    this.sounds.set(text, making);
    return making;
  }

  /** One sentence as sound, through the speakers; resolves when it has been said, or cut off. */
  private async play(
    text: string,
    turn: number,
    ofReply: boolean,
    progress?: (part: number) => void,
  ): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    const sound = await this.soundFor(text);
    this.sounds.delete(text);
    if (!sound || !this.state.on || (ofReply && turn !== this.speakingTurn)) return;
    if (!ofReply && (turn !== this.turn || this.state.phase !== "working")) return;
    // The next sentence's sound is made while this one is said, so there is no gap between them.
    const next = ofReply ? this.queue[0] : undefined;
    if (next) void this.soundFor(next);
    await new Promise<void>((resolve) => {
      const node = ctx.createBufferSource();
      node.buffer = sound;
      node.connect(this.out ?? ctx.destination);
      const began = ctx.currentTime;
      const timer = progress
        ? setInterval(() => {
            progress(Math.min(1, (ctx.currentTime - began) / sound.duration));
          }, 80)
        : null;
      node.onended = () => {
        if (timer) clearInterval(timer);
        if (this.playing === node) this.playing = null;
        resolve();
      };
      if (!ofReply) this.aside = node;
      if (ofReply) this.playing = node;
      node.start();
      if (ofReply) this.event({ kind: "speaking", text, at: Date.now() });
      if (ofReply && !this.timing.has("sound")) {
        this.timing.mark("sound", performance.now());
        console.info(this.timing.line());
        const numbers = this.timing.numbers();
        if (numbers) this.event({ kind: "turn", ...numbers, at: Date.now() });
        if (numbers) this.patchMessage(this.agentMsg, { ms: numbers.ms });
        this.replies += 1;
      }
    });
  }

  private speakTick(level: number, now: number): void {
    if (this.o.turnTaking?.interruptions === false) return;
    if (this.state.muted || !this.playing || this.checking) return;
    // Loudness can't tell the person from the reply coming back through the speakers (it was tried:
    // with real speakers nothing short of shouting got through). So when the microphone has sound in
    // it, what it holds is heard, by the surer model, and it is their words that interrupt: two of
    // their own, not the reply's and not "okay"; or "stop" or "wait" alone.
    // Sound, or a voice the detector heard under it: echo cancelling leaves little of either.
    if (level > Math.max(0.01, this.floor * 2.2) || this.heardBy.voiceWithin(now, 300)) {
      if (now - this.overAt > 700) this.overFrom = now;
      this.overAt = now;
    }
    // Sound at the microphone while Anur talks: its voice is turned down at once, as a person's
    // drops when someone starts to speak, and comes back up if it was nothing. Quieter, less
    // of it leaks back into the microphone, so the person's words are heard more surely.
    this.duck(now - this.overAt < 700);
    if (now - this.overAt > 700 || now - this.lastOverCheck < OVER_MS) return;
    this.lastOverCheck = now;
    this.checking = true;
    const turn = this.speakingTurn;
    // The last few seconds, not the whole reply so far: the check stays as quick at the end of
    // a long answer as at its start.
    void this.hear(true, OVER_TAIL_S).then((heard) => {
      this.checking = false;
      if (turn !== this.speakingTurn || this.state.phase !== "speaking") return;
      // A word of their own, though not enough to stop it: they may be starting as it ends.
      const listening = { backchannels: this.o.turnTaking?.backchannels ?? [] };
      if (ownWords(heard, this.replyText, listening).length) this.ownAt = performance.now();
      if (!interrupts(heard, this.replyText, listening)) return;
      // They are talking: it stops, and what they have said so far opens their turn. Only this
      // stretch of it: an "okay" said earlier that stopped nothing isn't part of what they say now.
      this.keepFrom = this.wordsFrom(now);
      this.speakingTurn += 1;
      this.hush();
      this.closeAgent(true);
      // The person has moved on: the rest of the answer isn't wanted, nor the work behind it.
      this.answer?.abort();
      this.answer = null;
      this.event({ kind: "interrupted", at: Date.now() });
      this.cut = this.queue.length ? { rest: [...this.queue], at: performance.now() } : null;
      this.queue = [];
      this.replyDone = true;
      this.event({ kind: "idle", at: Date.now() });
      this.spoke = true;
      this.spokeAt = this.lastLoud = this.sameSince = performance.now();
      this.lastHeard = heard;
      this.set({
        phase: "listening",
        heard: "",
        caption: heard,
        settled: Math.max(0, heard.lastIndexOf(" ")),
        about: null,
      });
    });
  }

  /** Where the person's words over a reply start: when the sound began, within the last seconds heard. */
  private wordsFrom(now: number): number {
    return Math.max(this.overFrom - 300, now - OVER_TAIL_S * 1000);
  }

  /** Anur's voice down while the person may be talking, and back up after. */
  private duck(down: boolean): void {
    const out = this.out;
    if (!out || !this.ctx) return;
    const to = down ? DUCKED : 1;
    if (Math.abs(out.gain.value - to) < 0.01) return;
    out.gain.setTargetAtTime(to, this.ctx.currentTime, 0.04);
  }

  /** A short soft sound for what can't be seen without looking: heard, microphone off, microphone on. */
  private chime(kind: "heard" | "mic-off" | "mic-on"): void {
    const ctx = this.ctx;
    if (!ctx || this.state.muted) return;
    const notes = kind === "heard" ? [660] : kind === "mic-on" ? [520, 780] : [780, 520];
    notes.forEach((hz, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = ctx.currentTime + i * 0.09;
      osc.type = "sine";
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(CHIME, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.11);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.13);
    });
  }

  private hush(): void {
    this.duck(false);
    this.sounds.clear();
    try {
      this.playing?.stop();
    } catch {
      // Already ended.
    }
    this.playing = null;
  }

  /** The reply is over, or was cut short: the floor is the person's again. */
  private endSpeaking(): void {
    this.closeAgent(false);
    this.speakingTurn += 1;
    this.hush();
    this.queue = [];
    this.event({ kind: "idle", at: Date.now() });
    // Talking as the reply ended: what they have said so far is kept, and is the start of their turn.
    const talking = performance.now() - this.ownAt < 1500;
    if (talking) {
      this.keepFrom = this.wordsFrom(performance.now());
      this.spoke = true;
      this.spokeAt = this.lastLoud = this.sameSince = performance.now();
    } else this.record();
    this.idleAt = performance.now();
    const said = this.replyText;
    if (said) this.lastSaid = said;
    this.set({ phase: "listening", settled: said.length, caption: said });
    // The reply stays to be read a moment, then the bar is theirs.
    const turn = this.turn;
    setTimeout(() => {
      if (turn === this.turn && this.state.phase === "listening" && !this.spoke)
        this.set({ heard: "", caption: "", settled: 0, about: null });
    }, 2500);
  }
}

/** 16-bit PCM from Web Audio's samples. */
function pcm16(f: Float32Array): Int16Array {
  const pcm = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++)
    pcm[i] = Math.max(-32768, Math.min(32767, Math.round((f[i] ?? 0) * 32767)));
  return pcm;
}

/** The microphone's sound as it comes, 32 ms at a time (tap.worklet.js), made in the page. */
const TAP = `class VoiceTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(512); this.at = 0; }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.at++] = ch[i];
      if (this.at === 512) { this.port.postMessage(this.buf.slice()); this.at = 0; }
    }
    return true;
  }
}
registerProcessor("voice-tap", VoiceTap);`;
let tapMade: string | null = null;
const tapBlob = () =>
  (tapMade ??= URL.createObjectURL(new Blob([TAP], { type: "text/javascript" })));
