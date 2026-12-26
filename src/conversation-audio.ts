/**
 * Where a conversation's sound comes from and goes to: the page's microphone and speakers
 * (`PageAudio`), or samples from anything else, as a server or a call (`StreamAudio` in
 * `@heyanurai/voice/node`). The conversation decides; this only opens, records and plays.
 */

/** A sentence's sound, ready to play: made by `clip`, and played only by what made it. */
export type Clip = {
  /** How long it is; about how long, while it is still being made (`clipStream`). */
  readonly ms: number;
};

/** A clip being played. */
export type Playing = {
  /** How much of it has been said, 0 to 1. */
  part: () => number;
  /** Cut it off; nothing when it has already ended. */
  stop: () => void;
};

export type ConversationAudio = {
  /**
   * The conversation starts: get ready to play, through this speaker (`AudioDevice.id`) where
   * there is a choice. It may start again after `close`.
   */
  open: (options: { speaker?: string | undefined }) => Promise<void>;
  /** The conversation is over: let go of everything. */
  close: () => void;
  /** Speak through another speaker, where there is a choice. */
  setSpeaker?: (id: string | undefined) => Promise<void>;

  /**
   * Open the microphone; false when it was closed while it was being opened. `frame` is given
   * its sound as it comes, 512 samples at 16 kHz at a time, for the voice detector.
   */
  openMic: (options: {
    microphone?: string | undefined;
    frame?: ((sound: Float32Array) => void) | undefined;
  }) => Promise<boolean>;
  closeMic: () => void;
  /** Start a fresh recording of the microphone; false when it isn't open. */
  record: () => boolean;
  /** The recording to now, at 16 kHz; null when there is none, or it was started over meanwhile. */
  recorded: () => Promise<Float32Array | null>;

  /** How loud the microphone is now, and the conversation's own voice (RMS, 0 to 1). */
  level: () => number;
  voiceLevel: () => number;

  /** A sound from the engine (a WAV), made ready to play, `speed` times faster; null when it can't be read. */
  clip: (wav: ArrayBuffer, speed?: number) => Promise<Clip | null>;
  /**
   * The same, of a sound still being made (a WAV at a time): ready with the first of it, and the
   * rest played after it with no gap. `ms` is about how long it will be; `tail`, the most
   * silence to leave after its last word (ms), where more follows it. Left out, a sentence is
   * played once all of it is made.
   */
  clipStream?: (
    wavs: AsyncIterable<ArrayBuffer>,
    options: { ms: number; tail?: number },
  ) => Promise<Clip | null>;
  /**
   * Play it now; `ended` is told when it is over or cut off, never before this returns. An
   * `aside` (a filler) isn't turned down by `duck`. Null when it isn't open.
   */
  play: (clip: Clip, options: { aside?: boolean; ended: () => void }) => Playing | null;
  /** The voice turned down while the person may be talking over it, and back up. */
  duck: (down: boolean) => void;
  /** A short soft sound: heard, microphone off, microphone on. Left out, there is none. */
  chime?: (kind: "heard" | "mic-off" | "mic-on") => void;
};
