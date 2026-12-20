import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { bytesIn } from "./fetch-to.ts";
import type { HearingPart, SpeakingPart } from "./parts.ts";
import { hasSpeech, type DetectingPart, type Listener } from "./parts.ts";

export type VoicePart = "ready" | "getting" | "none";
/** `turn` is the surer model a turn is acted on: until it is here, the quick one hears turns too. */
export type VoiceStatus = { hear: VoicePart; speak: VoicePart; turn: VoicePart };
/** With the switch, and how much of the download is here (0 to 1) while it comes. */
export type VoiceNow = VoiceStatus & { on: boolean; progress: number | null };

/** The folder inside the voice folder noting which apps have voice on, one empty file each. */
const USERS = ".on";

/**
 * Voice in Node: the parts that hear, speak and tell a voice (parts.ts), whichever
 * they are. Their files are fetched behind the app once it is switched on (`setOn`),
 * never in an installer. Which parts is the app's to say.
 */
/**
 * This computer's own place for an app's data, for the models: one folder for every app
 * using this package, so a computer fetches them once.
 */
export function defaultVoiceDir(): string {
  const home = homedir();
  if (process.platform === "darwin")
    return path.join(home, "Library", "Application Support", "heyanurai-voice");
  if (process.platform === "win32")
    return path.join(
      process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"),
      "heyanurai-voice",
    );
  return path.join(
    process.env.XDG_DATA_HOME ?? path.join(home, ".local", "share"),
    "heyanurai-voice",
  );
}

export type EngineOptions = {
  /**
   * Where the parts keep the files they fetch: apps sharing one fetch them once.
   * `defaultVoiceDir()` when left out, which every app using this package shares.
   */
  dir?: string;
  /** Hears the words as they come: quick, for captions; and the turn too, until `hearTurn` is ready. */
  hear: HearingPart;
  /** Hears the turn that is acted on: slower and surer. `hear` does it all when left out. */
  hearTurn?: HearingPart;
  speak: SpeakingPart;
  /** Tells whether sound is a voice at all: without it, loudness decides. */
  detect?: DetectingPart;
  /** Which app this is, for a folder several apps share: its files go only once none has voice on. */
  app?: string;
};

export class VoiceEngine {
  private getting: Promise<void> | null = null;
  private tries = 0;
  private on = false;
  private stop = new AbortController();
  private now: VoiceStatus = { hear: "none", speak: "none", turn: "none" };

  private readonly dir: string;
  private readonly hearing: HearingPart;
  private readonly turn: HearingPart | null;
  private readonly speaking: SpeakingPart;
  private readonly speech: DetectingPart | undefined;
  private readonly who: string;

  constructor(options: EngineOptions) {
    this.dir = options.dir ?? defaultVoiceDir();
    this.hearing = options.hear;
    this.turn = options.hearTurn ?? null;
    this.speaking = options.speak;
    this.speech = options.detect;
    this.who = options.app ?? "app";
  }

  /** The folder's notes of which apps have voice on: its files go only once none does. */
  private get users() {
    return path.join(this.dir, USERS);
  }

  /** Whether this app had voice on when it last ran, from the folder's note. */
  async wasOn(): Promise<boolean> {
    return readFile(path.join(this.users, this.who)).then(
      () => true,
      () => false,
    );
  }
  private speechReady = false;
  /** The open microphone's listener: one, kept while its sound keeps coming. */
  private live: Listener | null = null;

  status(): VoiceStatus {
    return this.now;
  }

  /** The status with the switch and, while files come, how far along they are by what is on disk. */
  async look(): Promise<VoiceNow> {
    const coming = this.on && Object.values(this.now).some((p) => p !== "ready");
    const all = [this.hearing, this.turn ?? undefined, this.speaking, this.speech].reduce(
      (sum, p) => sum + (p?.bytes ?? 0),
      0,
    );
    const progress = coming && all ? Math.min(0.99, (await bytesIn(this.dir)) / all) : null;
    return { ...this.now, on: this.on, progress };
  }

  /** Switched on, its files are fetched; switched off, a fetch under way ends and they are removed. */
  async setOn(on: boolean): Promise<void> {
    if (on === this.on) return;
    this.on = on;
    if (on) {
      await mkdir(this.users, { recursive: true }).catch(() => undefined);
      await writeFile(path.join(this.users, this.who), "").catch(() => undefined);
      this.tries = 0;
      this.stop = new AbortController();
      void this.fetchBehind();
      return;
    }
    this.stop.abort();
    await this.getting?.catch(() => undefined);
    this.now = { hear: "none", speak: "none", turn: "none" };
    this.speechReady = false;
    this.live = null;
    await rm(path.join(this.users, this.who), { force: true }).catch(() => undefined);
    // Another app on this computer still has voice on: its files stay for it.
    if ((await readdir(this.users).catch(() => [] as string[])).length) return;
    // Each try can fail on a file still held open (Windows): what is left goes on the next off.
    await rm(this.dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    await mkdir(this.dir, { recursive: true }).catch(() => undefined);
  }

  /** Get both parts ready, once, behind everything else; safe to call again. */
  fetchBehind(): Promise<void> {
    if (!this.on) return Promise.resolve();
    this.getting ??= Promise.all([
      this.make("hear", this.hearing),
      this.makeSpeech(),
      this.make("speak", this.speaking),
      // The larger model comes after: voice works on the quick one until it is here.
      this.turn ? this.make("turn", this.turn) : Promise.resolve(),
    ])
      .then(() => {
        // A fetch that failed (the network dropped) is tried again in a while, a few times.
        const missing = Object.values(this.now).includes("none");
        if (this.on && missing && this.tries++ < 5)
          setTimeout(() => void this.fetchBehind(), 30_000);
      })
      .finally(() => {
        this.getting = null;
      });
    return this.getting;
  }

  /** A part's state; with no part of its own for the turn, hearing's is the turn's too. */
  private mark(which: keyof VoiceStatus, part: VoicePart): void {
    const both = which === "hear" && !this.turn;
    this.now = { ...this.now, [which]: part, ...(both ? { turn: part } : {}) };
  }

  private async make(which: keyof VoiceStatus, part: HearingPart | SpeakingPart): Promise<void> {
    try {
      const signal = this.stop.signal;
      await part.ready({
        dir: this.dir,
        fetching: () => {
          this.mark(which, "getting");
        },
        signal,
      });
      if (!signal.aborted) this.mark(which, "ready");
    } catch (e) {
      this.mark(which, "none");
      if (!this.on) return;
      console.warn(`Voice couldn't get ${part.name} ready:`, e);
    }
  }

  /** Small and not shown in the status: until it is here, loudness stands in for it. */
  private async makeSpeech(): Promise<void> {
    try {
      await this.speech?.ready({
        dir: this.dir,
        fetching: () => undefined,
        signal: this.stop.signal,
      });
      this.speechReady = !!this.speech && !this.stop.signal.aborted;
    } catch (e) {
      if (this.on)
        console.warn(`Voice couldn't get ${this.speech?.name ?? "its detector"} ready:`, e);
    }
  }

  /**
   * How sure each 32 ms of the open microphone is a voice; null when that can't be told.
   * `fresh` is a microphone just opened: nothing heard before belongs to it.
   */
  async listen(
    pcm: Float32Array,
    { fresh = false }: { fresh?: boolean } = {},
  ): Promise<number[] | null> {
    if (!this.speech || !this.speechReady) return null;
    if (fresh || !this.live) this.live = this.speech.listener({ dir: this.dir });
    return this.live(pcm).catch(() => null);
  }

  /** Voice mode was started: the models that hear are loaded now, not at the first words. */
  async warm(): Promise<void> {
    const at = { dir: this.dir };
    if (this.now.hear === "ready") await this.hearing.warm?.(at).catch(() => undefined);
    if (this.now.turn === "ready") await this.turn?.warm?.(at).catch(() => undefined);
  }

  /** What was said, from sound at 16 kHz; empty when nothing was, or hearing isn't ready. */
  async hear(
    pcm: Float32Array,
    { turn = false, soFar }: { turn?: boolean; soFar?: (words: string) => void } = {},
  ): Promise<string> {
    if (this.now.hear !== "ready") return "";
    // No voice in it, no words: given a murmur, hearing makes them up ("Thank you.").
    if (this.speech && this.speechReady) {
      const sure = await this.speech
        .listener({ dir: this.dir })(pcm)
        .catch(() => null);
      if (sure && !hasSpeech(sure)) return "";
    }
    const part = turn && this.turn && this.now.turn === "ready" ? this.turn : this.hearing;
    return part.hear(pcm, { dir: this.dir, ...(soFar ? { soFar } : {}) });
  }

  /** The text as speech, each piece of sound as it is made; false when speaking isn't ready or failed. */
  async speak(
    text: string,
    { piece, voice }: { piece: (wav: Uint8Array) => void; voice?: string | undefined },
  ): Promise<boolean> {
    if (this.now.speak !== "ready" || !text.trim()) return false;
    const at = { dir: this.dir, piece, ...(voice ? { voice } : {}) };
    return this.speaking.speak(text.trim().slice(0, 600), at).then(
      () => true,
      () => false,
    );
  }
}
