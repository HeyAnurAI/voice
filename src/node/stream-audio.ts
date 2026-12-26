import { FRAME, RATE } from "../audio.ts";
import { coming, type ComingOptions } from "../coming.ts";
import type { Clip, ConversationAudio, Playing } from "../conversation-audio.ts";
import { faster } from "../fillers.ts";
import { resampled } from "./resample.ts";
import { readWav } from "../wav.ts";

export type StreamAudioOptions = {
  /** Given what the conversation says as it says it: 16-bit PCM at 16 kHz, 20 ms at a time. */
  send: (pcm: Int16Array) => void;
  /** What it was saying was cut off: drop what was sent and hasn't been played yet. */
  cut?: () => void;
};

/** How often sound is sent, and how much at a time. */
const SEND_MS = 20;
const SEND = (RATE * SEND_MS) / 1000;
/** How far ahead of its time sound is sent, so a late timer isn't heard as a gap. */
const AHEAD_MS = 100;
/** The voice while the person may be talking over it, of its full loudness, and how soon it gets there. */
const DUCKED = 0.3;
const DUCK_STEP = 1 - Math.exp(-1 / (0.04 * RATE));
/** How much of the latest sound its level is taken from: about 21 ms, as in a page. */
const LEVEL = 336;
/** With nothing received for this long, the microphone is quiet. */
const STALE_MS = 200;

/** Its sound at 16 kHz so far; `done` when that is all of it. */
type StreamClip = Clip & { readonly pcm: Float32Array; readonly done: boolean };

/**
 * A conversation's sound where there is no page: samples given to `receive` are its microphone,
 * and what it says goes to `send` as it would be played, in real time. For a server, a socket,
 * a call. What comes in should have no echo of what goes out, as a headset or a phone has none.
 *
 * ```ts
 * const audio = new StreamAudio({ send: (pcm) => socket.send(pcm) });
 * const conversation = new Conversation({ engine: localEngine(engine), agent, audio });
 * socket.on("message", (pcm) => audio.receive(pcm));
 * await conversation.start();
 * ```
 */
export class StreamAudio implements ConversationAudio {
  private readonly o: StreamAudioOptions;
  private isOpen = false;
  private micOpen = false;
  private frame: ((sound: Float32Array) => void) | null = null;
  /** The recording since `record`, as it came. */
  private pieces: Float32Array[] = [];
  /** The latest sound, for its level, and when it came. */
  private latest = new Float32Array(LEVEL);
  private receivedAt = -Infinity;
  /** Sound on its way to the voice detector, until there is a whole frame. */
  private framed = new Float32Array(FRAME);
  private framedFor = 0;

  private readonly playing = new Set<Playing>();
  private gain = 1;
  private gainTo = 1;
  private sentLevel = 0;

  constructor(options: StreamAudioOptions) {
    this.o = options;
  }

  /** The person's sound as it comes: 16-bit PCM at 16 kHz, one channel, any length at a time. */
  receive(pcm: Int16Array): void {
    if (!this.micOpen || !pcm.length) return;
    const sound = Float32Array.from(pcm, (v) => v / 32768);
    this.pieces.push(sound);
    const take = sound.subarray(-LEVEL);
    this.latest.copyWithin(0, take.length);
    this.latest.set(take, LEVEL - take.length);
    this.receivedAt = performance.now();
    if (!this.frame) return;
    for (let at = 0; at < sound.length;) {
      const part = sound.subarray(at, at + FRAME - this.framedFor);
      this.framed.set(part, this.framedFor);
      this.framedFor += part.length;
      at += part.length;
      if (this.framedFor < FRAME) return;
      this.framedFor = 0;
      this.frame(this.framed.slice());
    }
  }

  open(): Promise<void> {
    this.isOpen = true;
    return Promise.resolve();
  }

  close(): void {
    this.isOpen = false;
    this.closeMic();
    for (const p of [...this.playing]) p.stop();
  }

  openMic({ frame }: { frame?: ((sound: Float32Array) => void) | undefined }): Promise<boolean> {
    if (!this.isOpen) return Promise.resolve(false);
    this.micOpen = true;
    this.frame = frame ?? null;
    this.framedFor = 0;
    return Promise.resolve(true);
  }

  closeMic(): void {
    this.micOpen = false;
    this.frame = null;
    this.pieces = [];
    this.latest.fill(0);
  }

  record(): boolean {
    if (!this.micOpen) return false;
    this.pieces = [];
    return true;
  }

  recorded(): Promise<Float32Array | null> {
    if (!this.pieces.length) return Promise.resolve(null);
    const all = new Float32Array(this.pieces.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of this.pieces) {
      all.set(p, at);
      at += p.length;
    }
    // Kept as one: a long recording heard again and again isn't joined from its start each time.
    this.pieces = [all];
    return Promise.resolve(all);
  }

  level(): number {
    return performance.now() - this.receivedAt < STALE_MS ? rms(this.latest) : 0;
  }

  voiceLevel(): number {
    return this.playing.size ? this.sentLevel : 0;
  }

  clip(wav: ArrayBuffer, speed = 1): Promise<StreamClip | null> {
    try {
      const { pcm, rate } = readWav(new Uint8Array(wav));
      let sound: Float32Array = Float32Array.from(pcm, (v) => v / 32768);
      if (speed !== 1) sound = faster(sound, speed, rate);
      sound = resampled(sound, rate, RATE);
      return Promise.resolve({ ms: (sound.length / RATE) * 1000, pcm: sound, done: true });
    } catch {
      return Promise.resolve(null);
    }
  }

  async clipStream(
    wavs: AsyncIterable<ArrayBuffer>,
    options: ComingOptions,
  ): Promise<StreamClip | null> {
    const sound = await coming(wavs, options).catch(() => null);
    if (!sound) return null;
    let came: Float32Array = new Float32Array(0);
    let pcm: Float32Array = new Float32Array(0);
    let taken = 0;
    let done = false;
    const take = () => {
      if (done || (taken === sound.pieces.length && !sound.done)) return;
      came = joined([came, ...sound.pieces.slice(taken)]);
      taken = sound.pieces.length;
      done = sound.done;
      const next = resampled(came, sound.rate, RATE, { start: pcm.length, more: !done });
      pcm = joined([pcm, next]);
    };
    return {
      get ms() {
        return sound.ms;
      },
      get pcm() {
        take();
        return pcm;
      },
      get done() {
        take();
        return done;
      },
    };
  }

  play(clip: Clip, { aside = false, ended }: { aside?: boolean; ended: () => void }) {
    if (!this.isOpen) return null;
    const sound = clip as StreamClip;
    let began = performance.now();
    let at = 0;
    let over = false;
    const finish = () => {
      over = true;
      clearInterval(timer);
      this.playing.delete(playing);
      // Never before `play` or `stop` returns, as in a page.
      queueMicrotask(ended);
    };
    const send = () => {
      const { pcm, done } = sound;
      const now = performance.now() - began;
      // Its last 20 ms may be short; before that, a short one waits for the rest of it.
      while (at + (done ? 1 : SEND) <= pcm.length && (at / RATE) * 1000 < now + AHEAD_MS) {
        this.o.send(this.toSend(pcm.subarray(at, at + SEND), aside));
        at += SEND;
      }
      const sent = (at / RATE) * 1000;
      if (done) {
        if (now >= (pcm.length / RATE) * 1000) finish();
        // All that has come was said: the rest is as much later as it takes to come.
      } else if (sent < now) began += now - sent;
    };
    const playing: Playing = {
      part: () => (sound.ms ? Math.min(1, (performance.now() - began) / sound.ms) : 1),
      stop: () => {
        if (over) return;
        finish();
        this.o.cut?.();
      },
    };
    const timer = setInterval(send, SEND_MS);
    this.playing.add(playing);
    send();
    return playing;
  }

  /** 20 ms of it, as loud as it should be now: a turn down or up is a slope, not a click. */
  private toSend(sound: Float32Array, aside: boolean): Int16Array {
    const pcm = new Int16Array(SEND);
    let sum = 0;
    sound.forEach((v, i) => {
      this.gain += (this.gainTo - this.gain) * DUCK_STEP;
      const out = Math.max(-1, Math.min(1, aside ? v : v * this.gain));
      sum += out * out;
      pcm[i] = Math.round(out * 32767);
    });
    this.sentLevel = Math.sqrt(sum / SEND);
    return pcm;
  }

  duck(down: boolean): void {
    this.gainTo = down ? DUCKED : 1;
  }
}

function joined(sounds: readonly Float32Array[]): Float32Array {
  const all = new Float32Array(sounds.reduce((n, s) => n + s.length, 0));
  let at = 0;
  for (const s of sounds) {
    all.set(s, at);
    at += s.length;
  }
  return all;
}

function rms(sound: Float32Array): number {
  let sum = 0;
  for (const x of sound) sum += x * x;
  return Math.sqrt(sum / sound.length);
}
