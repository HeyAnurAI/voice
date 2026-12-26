/**
 * What a conversation is given and gives: the engine that hears and speaks (`Engine`), the
 * agent that answers (`Agent`), its options, its state and its events. Types only; the
 * conversation itself is conversation.ts.
 */
import type { ConversationAudio } from "./conversation-audio.ts";
import type { LocalCommand } from "./local.ts";
import type { TurnNumbers } from "./timing.ts";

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
  | { kind: "error"; message: string; at: number }
  /**
   * A turn let go of without asking the agent: its hearing found no words, or only a cough or
   * an "um". `caption` is what the captions showed meanwhile; `heard`, what the turn's hearing said.
   */
  | {
      kind: "dropped";
      caption: string;
      heard: string;
      why: "no words" | "not a message";
      at: number;
    };

/** A microphone or speaker the page may use. */
export type AudioDevice = { id: string; label: string };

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
   * The same, a WAV at a time as it is made, so it starts before all of it is; none when it can't
   * be said. Left out, `speak` says everything.
   */
  speakStream?: (text: string, options: SpeakOptions) => AsyncIterable<ArrayBuffer>;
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
  /**
   * Where its sound comes from and goes to; the page's microphone and speakers when left out.
   * `StreamAudio` (@heyanurai/voice/node) runs a conversation on a server.
   */
  audio?: ConversationAudio;
};
