import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { bytesIn } from "./fetch-to.ts";
import type {
  Models,
  Role,
  RoleModels,
  VoiceInfo,
  VoiceNow,
  VoicePart,
  VoiceStatus,
} from "../catalog.ts";
import {
  hasSpeech,
  type DetectingPart,
  type HearingPart,
  type Listener,
  type SpeakingPart,
} from "./parts.ts";

/** The folder inside the voice folder noting which apps have voice on, one empty file each. */
const USERS = ".on";
/** The folder inside the voice folder keeping each app's chosen models, a JSON file each. */
const CHOSEN = ".chosen";

const ROLES: readonly Role[] = ["hear", "hearTurn", "speak", "detect"];
/** Each role's state in `VoiceStatus`. */
const STATUS: Record<Role, keyof VoiceStatus | null> = {
  hear: "hear",
  hearTurn: "turn",
  speak: "speak",
  detect: null,
};
type AnyPart = HearingPart | SpeakingPart | DetectingPart;
export type { Models, Role, RoleModels, VoiceNow, VoicePart, VoiceStatus };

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
  /** Other parts each role may be switched to (`choose`), besides the one given for it. */
  choices?: {
    hear?: readonly HearingPart[];
    hearTurn?: readonly HearingPart[];
    speak?: readonly SpeakingPart[];
    detect?: readonly DetectingPart[];
  };
};

/**
 * Voice in Node: the parts that hear, speak and tell a voice (parts.ts), whichever
 * they are. Their files are fetched behind the app once it is switched on (`setOn`),
 * never in an installer. Which parts is the app's to say, and `choose` changes one.
 */

export class VoiceEngine {
  private getting: Promise<void> | null = null;
  private tries = 0;
  private on = false;
  private stop = new AbortController();
  private now: VoiceStatus = { hear: "none", speak: "none", turn: "none" };

  private readonly dir: string;
  private hearing: HearingPart;
  private turn: HearingPart | null;
  private speaking: SpeakingPart;
  private speech: DetectingPart | undefined;
  private readonly who: string;
  /** Every part each role may have, the given one first. */
  private readonly pool: Record<Role, readonly AnyPart[]>;

  constructor(options: EngineOptions) {
    this.dir = options.dir ?? defaultVoiceDir();
    this.hearing = options.hear;
    this.turn = options.hearTurn ?? null;
    this.speaking = options.speak;
    this.speech = options.detect;
    this.who = options.app ?? "app";
    const c = options.choices ?? {};
    const unique = (parts: readonly (AnyPart | undefined)[]) =>
      parts.filter((p, i): p is AnyPart => !!p && parts.findIndex((q) => q?.name === p.name) === i);
    this.pool = {
      hear: unique([options.hear, ...(c.hear ?? [])]),
      hearTurn: unique([options.hearTurn, ...(c.hearTurn ?? [])]),
      speak: unique([options.speak, ...(c.speak ?? [])]),
      detect: unique([options.detect, ...(c.detect ?? [])]),
    };
  }

  /** The part a role has now. */
  private current(role: Role): AnyPart | null {
    if (role === "hear") return this.hearing;
    if (role === "hearTurn") return this.turn;
    if (role === "speak") return this.speaking;
    return this.speech ?? null;
  }

  /** Each role's parts, which is chosen, and whether each one's files are here. */
  async models(): Promise<Models> {
    const at = { dir: this.dir };
    const one = async (role: Role): Promise<RoleModels> => {
      const chosen = this.current(role);
      const key = STATUS[role];
      const state: VoicePart = !chosen
        ? "ready"
        : key
          ? this.now[key]
          : this.speechReady
            ? "ready"
            : "none";
      return {
        chosen: chosen?.name ?? null,
        optional: role === "hearTurn" || role === "detect",
        state,
        options: await Promise.all(
          this.pool[role].map(async (p) => ({
            name: p.name,
            label: p.label ?? p.name,
            ...(p.about ? { about: p.about } : {}),
            ...(p.licence ? { licence: p.licence } : {}),
            ...(p.bytes !== undefined ? { bytes: p.bytes } : {}),
            here: p.has ? await p.has(at).catch(() => false) : null,
          })),
        ),
      };
    };
    const [hear, hearTurn, speak, detect] = await Promise.all(ROLES.map(one));
    return { hear, hearTurn, speak, detect } as Models;
  }

  /**
   * Switch a role to another of its parts, by name; null empties an optional role. The new
   * part's files are fetched now if voice is on. Kept for the next run, per app.
   */
  async choose(role: Role, name: string | null): Promise<void> {
    const part = name === null ? null : (this.pool[role].find((p) => p.name === name) ?? null);
    if (name !== null && !part) throw new Error(`No part named ${name} for ${role}.`);
    if (part === null && (role === "hear" || role === "speak"))
      throw new Error(`${role} can't be left empty.`);
    if (this.current(role)?.name === (part?.name ?? null)) return;
    this.set(role, part);
    await this.saveChoices();
    if (!this.on) return;
    if (role === "detect") void this.makeSpeech();
    else if (part) void this.make(STATUS[role] as keyof VoiceStatus, part as HearingPart);
  }

  /** The speaking part's voices, for a picker. */
  voices(): readonly VoiceInfo[] {
    return this.speaking.voices ?? [];
  }

  private set(role: Role, part: AnyPart | null): void {
    if (role === "hear") {
      this.hearing = part as HearingPart;
      this.mark("hear", "none");
    } else if (role === "hearTurn") {
      this.turn = part as HearingPart | null;
      // No turn of its own: hearing's state is the turn's too.
      this.now = { ...this.now, turn: this.turn ? "none" : this.now.hear };
    } else if (role === "speak") {
      this.speaking = part as SpeakingPart;
      this.mark("speak", "none");
    } else {
      this.speech = (part as DetectingPart | null) ?? undefined;
      this.speechReady = false;
      this.live = null;
    }
  }

  private get chosenFile() {
    return path.join(this.dir, CHOSEN, `${this.who}.json`);
  }

  private async saveChoices(): Promise<void> {
    const names = Object.fromEntries(ROLES.map((r) => [r, this.current(r)?.name ?? null]));
    await mkdir(path.dirname(this.chosenFile), { recursive: true }).catch(() => undefined);
    await writeFile(this.chosenFile, JSON.stringify(names)).catch(() => undefined);
  }

  /** What this app chose last time, where those parts are still offered. */
  private async loadChoices(): Promise<void> {
    const text = await readFile(this.chosenFile, "utf8").catch(() => null);
    if (!text) return;
    let names: Partial<Record<Role, string | null>>;
    try {
      names = JSON.parse(text) as typeof names;
    } catch {
      return;
    }
    for (const role of ROLES) {
      const name = names[role];
      if (name === undefined) continue;
      if (name === null && (role === "hearTurn" || role === "detect")) this.set(role, null);
      const part = this.pool[role].find((p) => p.name === name);
      if (part) this.set(role, part);
    }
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
      await this.loadChoices();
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

  /** Whether `part` still has the place `which` is the state of: one switched away from says nothing. */
  private still(which: keyof VoiceStatus, part: AnyPart): boolean {
    const role = which === "turn" ? "hearTurn" : which;
    return this.current(role) === part;
  }

  private async make(which: keyof VoiceStatus, part: HearingPart | SpeakingPart): Promise<void> {
    try {
      const signal = this.stop.signal;
      await part.ready({
        dir: this.dir,
        fetching: () => {
          if (this.still(which, part)) this.mark(which, "getting");
        },
        signal,
      });
      if (!signal.aborted && this.still(which, part)) this.mark(which, "ready");
    } catch (e) {
      if (!this.still(which, part)) return;
      this.mark(which, "none");
      if (!this.on) return;
      console.warn(`Voice couldn't get ${part.name} ready:`, e);
    }
  }

  /** Small and not shown in the status: until it is here, loudness stands in for it. */
  private async makeSpeech(): Promise<void> {
    const part = this.speech;
    try {
      await part?.ready({
        dir: this.dir,
        fetching: () => undefined,
        signal: this.stop.signal,
      });
      if (part === this.speech) this.speechReady = !!part && !this.stop.signal.aborted;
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
