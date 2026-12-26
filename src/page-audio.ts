/** A conversation's sound in a page: its microphone and speakers, through Web Audio. */
import { FRAME, RATE } from "./audio.ts";
import { coming, type Coming, type ComingOptions } from "./coming.ts";
import type { Clip, ConversationAudio, Playing } from "./conversation-audio.ts";
import { faster } from "./fillers.ts";

/** How long to wait for the recording to hand over what it holds, before hearing it without. */
const FLUSH_MS = 150;
/** The voice while the person may be talking over it, of its full loudness. */
const DUCKED = 0.3;
/** How loud a chime is: under the voice, never startling. */
const CHIME = 0.045;

type PageClip = Clip & { sound: AudioBuffer };
type ComingClip = Clip & { coming: Coming };

export class PageAudio implements ConversationAudio {
  private readonly tapUrl: string | URL | undefined;
  private ctx: AudioContext | null = null;
  private decodeCtx: AudioContext | null = null;
  /** What the voice goes through: turned down while the person may be talking over it. */
  private out: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private voiceMeter: AnalyserNode | null = null;

  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  /** Moved on by each close, so a microphone still being opened then lets go of what it got. */
  private micEpoch = 0;

  /** The microphone's sound on its way to the voice detector. */
  private tap: AudioWorkletNode | null = null;
  private tapSource: MediaStreamAudioSourceNode | null = null;
  private tapReady: Promise<void> | null = null;

  constructor({ tapUrl }: { tapUrl?: string | URL | undefined } = {}) {
    this.tapUrl = tapUrl;
  }

  async open({ speaker }: { speaker?: string | undefined }): Promise<void> {
    this.ctx = new AudioContext();
    this.decodeCtx = new AudioContext({ sampleRate: RATE });
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.out = this.ctx.createGain();
    this.out.connect(this.ctx.destination);
    this.voiceMeter = this.ctx.createAnalyser();
    this.voiceMeter.fftSize = 1024;
    this.out.connect(this.voiceMeter);
    await this.setSpeaker(speaker);
  }

  close(): void {
    this.closeMic();
    void this.ctx?.close();
    void this.decodeCtx?.close();
    this.ctx = this.decodeCtx = this.analyser = this.out = this.voiceMeter = null;
    this.tapReady = null;
  }

  async setSpeaker(id: string | undefined): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- it adds setSinkId, which the DOM types lack
    const ctx = this.ctx as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    await ctx?.setSinkId?.(id ?? "").catch(() => undefined);
  }

  async openMic({
    microphone,
    frame,
  }: {
    microphone?: string | undefined;
    frame?: ((sound: Float32Array) => void) | undefined;
  }): Promise<boolean> {
    const epoch = this.micEpoch;
    const stream = await navigator.mediaDevices.getUserMedia({
      // The microphone doesn't turn itself up in the quiet: that made a silence sound like speech.
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: false,
        ...(microphone ? { deviceId: { exact: microphone } } : {}),
      },
    });
    // Closed while it was asked for: it is let go of at once.
    if (epoch !== this.micEpoch || !this.ctx || !this.analyser) {
      for (const t of stream.getTracks()) t.stop();
      return false;
    }
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = stream;
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);
    if (frame) void this.openTap(frame);
    return true;
  }

  /** The open microphone given out as it comes. Without it, loudness decides. */
  private async openTap(frame: (sound: Float32Array) => void): Promise<void> {
    const ctx = this.decodeCtx;
    const stream = this.stream;
    if (!ctx || !stream) return;
    try {
      this.tapReady ??= ctx.audioWorklet.addModule(String(this.tapUrl ?? tapBlob()));
      await this.tapReady;
      if (this.stream !== stream) return;
      this.tapSource = ctx.createMediaStreamSource(stream);
      this.tap = new AudioWorkletNode(ctx, "voice-tap", { numberOfOutputs: 0 });
      this.tap.port.onmessage = (e: MessageEvent<Float32Array>) => {
        frame(e.data);
      };
      this.tapSource.connect(this.tap);
    } catch {
      this.tapReady = null;
    }
  }

  /** The microphone let go of, so the system shows it is off. */
  closeMic(): void {
    this.micEpoch += 1;
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.source?.disconnect();
    this.tapSource?.disconnect();
    if (this.tap) this.tap.port.onmessage = null;
    this.tap = this.tapSource = null;
    this.stream = this.source = this.recorder = null;
    this.chunks = [];
  }

  record(): boolean {
    if (!this.stream) return false;
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(this.stream);
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    recorder.start(200);
    this.recorder = recorder;
    this.chunks = chunks;
    return true;
  }

  /**
   * The recording to now. It hands its sound over every 200 ms: heard just after the voice stops,
   * the last of it may not be handed over yet, and a word cut short is heard as another, or as
   * nothing ("about the" as "about it"; 2026-12-21). Asked for, it comes in a few ms.
   */
  private flushed(recorder: MediaRecorder): Promise<void> {
    if (recorder.state !== "recording") return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        recorder.removeEventListener("dataavailable", done);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, FLUSH_MS);
      recorder.addEventListener("dataavailable", done);
      recorder.requestData();
    });
  }

  async recorded(): Promise<Float32Array | null> {
    const recorder = this.recorder;
    if (!recorder || !this.decodeCtx) return null;
    await this.flushed(recorder);
    if (recorder !== this.recorder || !this.chunks.length) return null;
    const sound = await this.decodeCtx.decodeAudioData(
      await new Blob(this.chunks, { type: recorder.mimeType }).arrayBuffer(),
    );
    return sound.getChannelData(0);
  }

  level(): number {
    return rms(this.analyser);
  }

  voiceLevel(): number {
    return rms(this.voiceMeter);
  }

  async clip(wav: ArrayBuffer, speed = 1): Promise<PageClip | null> {
    const ctx = this.ctx;
    if (!ctx) return null;
    let sound = await ctx.decodeAudioData(wav).catch(() => null);
    if (sound && speed !== 1) {
      const quick = faster(sound.getChannelData(0), speed, sound.sampleRate);
      sound = ctx.createBuffer(1, quick.length, sound.sampleRate);
      sound.getChannelData(0).set(quick);
    }
    return sound && { ms: sound.duration * 1000, sound };
  }

  async clipStream(
    wavs: AsyncIterable<ArrayBuffer>,
    options: ComingOptions,
  ): Promise<ComingClip | null> {
    const sound = await coming(wavs, options).catch(() => null);
    return (
      sound && {
        coming: sound,
        get ms() {
          return sound.ms;
        },
      }
    );
  }

  play(clip: Clip, { aside = false, ended }: { aside?: boolean; ended: () => void }) {
    const ctx = this.ctx;
    if (!ctx) return null;
    if ("coming" in clip)
      return playComing(
        ctx,
        (clip as ComingClip).coming,
        aside ? ctx.destination : (this.out ?? ctx.destination),
        ended,
      );
    const { sound } = clip as PageClip;
    const node = ctx.createBufferSource();
    node.buffer = sound;
    node.connect(aside ? ctx.destination : (this.out ?? ctx.destination));
    const began = ctx.currentTime;
    node.onended = ended;
    node.start();
    const playing: Playing = {
      part: () => Math.min(1, (ctx.currentTime - began) / sound.duration),
      stop: () => {
        try {
          node.stop();
        } catch {
          // Already ended.
        }
      },
    };
    return playing;
  }

  duck(down: boolean): void {
    const out = this.out;
    if (!out || !this.ctx) return;
    const to = down ? DUCKED : 1;
    if (Math.abs(out.gain.value - to) < 0.01) return;
    out.gain.setTargetAtTime(to, this.ctx.currentTime, 0.04);
  }

  chime(kind: "heard" | "mic-off" | "mic-on"): void {
    const ctx = this.ctx;
    if (!ctx) return;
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
}

/** A sound played while it is made: each piece is set to start where the one before it ends. */
function playComing(
  ctx: AudioContext,
  sound: Coming,
  to: AudioNode,
  ended: () => void,
): Playing | null {
  const nodes = new Set<AudioBufferSourceNode>();
  let set = 0;
  let over = false;
  /** When it would have begun, had no piece come late: what has been said is counted from here. */
  let began = ctx.currentTime;
  let next = began;
  const finish = () => {
    if (over) return;
    over = true;
    sound.changed = null;
    // Never before `play` or `stop` returns.
    queueMicrotask(ended);
  };
  const more = () => {
    for (; set < sound.pieces.length; set++) {
      const piece = sound.pieces[set];
      if (!piece?.length) continue;
      const buffer = ctx.createBuffer(1, piece.length, sound.rate);
      buffer.getChannelData(0).set(piece);
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(to);
      if (next < ctx.currentTime) {
        began += ctx.currentTime - next;
        next = ctx.currentTime;
      }
      node.start(next);
      next += buffer.duration;
      nodes.add(node);
      node.onended = () => {
        nodes.delete(node);
        if (!nodes.size && sound.done && set === sound.pieces.length) finish();
      };
    }
    if (!nodes.size && sound.done) finish();
  };
  sound.changed = more;
  more();
  return {
    part: () => (sound.ms ? Math.min(1, ((ctx.currentTime - began) * 1000) / sound.ms) : 1),
    stop: () => {
      for (const node of nodes) node.stop();
      finish();
    },
  };
}

function rms(a: AnalyserNode | null): number {
  if (!a) return 0;
  const buf = new Float32Array(a.fftSize);
  a.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const x of buf) sum += x * x;
  return Math.sqrt(sum / buf.length);
}

/** The microphone's sound as it comes, 32 ms at a time (tap.worklet.js), made in the page. */
const TAP = `class VoiceTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${String(FRAME)}); this.at = 0; }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.at++] = ch[i];
      if (this.at === ${String(FRAME)}) { this.port.postMessage(this.buf.slice()); this.at = 0; }
    }
    return true;
  }
}
registerProcessor("voice-tap", VoiceTap);`;
let tapMade: string | null = null;
const tapBlob = () =>
  (tapMade ??= URL.createObjectURL(new Blob([TAP], { type: "text/javascript" })));
