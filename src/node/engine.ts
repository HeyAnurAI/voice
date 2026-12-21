import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { bytesIn, counted } from "./fetch-to.ts";
import type {
  Download,
  EngineStatus,
  Models,
  PartState,
  Role,
  RoleModels,
  VoiceInfo,
} from "../catalog.ts";
import {
  hasSpeech,
  voiceOnly,
  type DetectingPart,
  type EndingPart,
  type HearingPart,
  type Listener,
  type SpeakingPart,
} from "./parts.ts";
import { RATE } from "../audio.ts";

/** The folder inside the voice folder noting which apps have voice on, one empty file each. */
const USERS = ".on";
/** The folder inside the voice folder keeping each app's chosen models, a JSON file each. */
const CHOSEN = ".chosen";

const ROLES: readonly Role[] = ["hear", "hearTurn", "speak", "detect", "endTurn"];
/** Each kept state's role. */
const ROLE_OF: Record<"hear" | "speak" | "turn", Role> = {
  hear: "hear",
  speak: "speak",
  turn: "hearTurn",
};
/** Each role's state in `VoiceStatus`. */
const STATUS: Record<Role, keyof VoiceStatus | null> = {
  hear: "hear",
  hearTurn: "turn",
  speak: "speak",
  detect: null,
  endTurn: null,
};
type AnyPart = HearingPart | SpeakingPart | DetectingPart | EndingPart;

/** What went wrong, with its cause: "fetch failed" alone doesn't say the network is down. */
function why(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  const cause = e instanceof Error && e.cause instanceof Error ? e.cause.message : "";
  return cause && !message.includes(cause) ? `${message}: ${cause}` : message;
}
/** The open microphone kept for telling whether a turn is over: Smart Turn hears eight seconds. */
const KEPT = 8 * RATE;
/** Roles that may be left empty. */
const OPTIONAL = new Set<Role>(["hearTurn", "detect", "endTurn"]);
export type { EngineStatus, Models, PartState, Role, RoleModels };

/** Each fetched role's state, kept inside: the turn's is `turn`. */
type VoiceStatus = { hear: PartState; speak: PartState; turn: PartState };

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
  /** Tells whether a turn is over by its sound (`finished`): without it, a pause's length decides. */
  endTurn?: EndingPart;
  /**
   * Which app this is, for a folder several apps share: the models' files go only once none has
   * voice on, and `wasOn` remembers it between runs. This run alone when left out.
   */
  app?: string;
  /** Other parts each role may be switched to (`choose`), besides the one given for it. */
  choices?: {
    hear?: readonly HearingPart[];
    hearTurn?: readonly HearingPart[];
    speak?: readonly SpeakingPart[];
    detect?: readonly DetectingPart[];
    endTurn?: readonly EndingPart[];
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
  /** Roles whose part can't run here at all (no runner for this system): not tried again. */
  private readonly cannot = new Set<keyof VoiceStatus>();
  /** Each part's fetch under way, so a part switched away from stops fetching. */
  private readonly fetches = new Map<AnyPart, AbortController>();
  /** Bytes each role's part has fetched while getting ready, for its progress bar. */
  private readonly got: Partial<Record<Role, { got: number }>> = {};
  /** Roles whose part can't run on this computer at all: not tried again, and said so. */
  private readonly unavailable = new Set<Role>();
  private now: VoiceStatus = { hear: "none", speak: "none", turn: "none" };

  private readonly dir: string;
  private hearing: HearingPart;
  private turn: HearingPart | null;
  private speaking: SpeakingPart;
  private speech: DetectingPart | undefined;
  private ending: EndingPart | undefined;
  private readonly who: string;
  /** Every part each role may have, the given one first. */
  private readonly pool: Record<Role, readonly AnyPart[]>;

  constructor(options: EngineOptions) {
    this.dir = options.dir ?? defaultVoiceDir();
    this.hearing = options.hear;
    this.turn = options.hearTurn ?? null;
    this.speaking = options.speak;
    this.speech = options.detect;
    this.ending = options.endTurn;
    // This run alone: two apps that don't say which they are never switch off each other's models.
    this.who = options.app ?? `run-${String(process.pid)}`;
    const c = options.choices ?? {};
    const unique = (parts: readonly (AnyPart | undefined)[]) =>
      parts.filter((p, i): p is AnyPart => !!p && parts.findIndex((q) => q?.name === p.name) === i);
    this.pool = {
      hear: unique([options.hear, ...(c.hear ?? [])]),
      hearTurn: unique([options.hearTurn, ...(c.hearTurn ?? [])]),
      speak: unique([options.speak, ...(c.speak ?? [])]),
      detect: unique([options.detect, ...(c.detect ?? [])]),
      endTurn: unique([options.endTurn, ...(c.endTurn ?? [])]),
    };
  }

  /** The part a role has now. */
  private current(role: Role): AnyPart | null {
    if (role === "hear") return this.hearing;
    if (role === "hearTurn") return this.turn;
    if (role === "speak") return this.speaking;
    if (role === "endTurn") return this.ending ?? null;
    return this.speech ?? null;
  }

  /** Each role's parts, which is chosen, and whether each one's files are here. */
  async models(): Promise<Models> {
    const at = { dir: this.dir };
    const one = async (role: Role): Promise<RoleModels> => {
      const chosen = this.current(role);
      const key = STATUS[role];
      const state: PartState = !chosen
        ? "ready"
        : key
          ? this.now[key]
          : (role === "endTurn" ? this.endingReady : this.speechReady)
            ? "ready"
            : "none";
      return {
        chosen: chosen?.name ?? null,
        optional: OPTIONAL.has(role),
        state,
        options: await Promise.all(
          this.pool[role].map(async (p) => ({
            name: p.name,
            label: p.label ?? p.name,
            ...(p.about ? { about: p.about } : {}),
            ...(p.licence ? { licence: p.licence } : {}),
            ...(p.sendsTo ? { sendsTo: p.sendsTo } : {}),
            ...(p.bytes !== undefined ? { bytes: p.bytes } : {}),
            here: p.has ? await p.has(at).catch(() => false) : null,
          })),
        ),
      };
    };
    const [hear, hearTurn, speak, detect, endTurn] = await Promise.all(ROLES.map(one));
    return { hear, hearTurn, speak, detect, endTurn } as Models;
  }

  /**
   * Switch a role to another of its parts, by name; null empties an optional role. The new
   * part's files are fetched now if voice is on. Kept for the next run, per app.
   */
  async choose(role: Role, name: string | null): Promise<void> {
    // On top of what was picked before: choosing before voice is on doesn't lose those.
    if (!this.loaded) await this.loadChoices();
    const part = name === null ? null : (this.pool[role].find((p) => p.name === name) ?? null);
    if (name !== null && !part) throw new Error(`No part named ${name} for ${role}.`);
    if (part === null && !OPTIONAL.has(role)) throw new Error(`${role} can't be left empty.`);
    if (this.current(role)?.name === (part?.name ?? null)) {
      await this.saveChoices();
      return;
    }
    const was = this.current(role);
    this.set(role, part);
    const key = STATUS[role];
    if (key) this.cannot.delete(key);
    this.unavailable.delete(role);
    delete this.failed[role];
    if (was) this.fetches.get(was)?.abort();
    await this.saveChoices();
    if (!this.on) return;
    if (role === "detect") void this.makeSpeech();
    else if (role === "endTurn") void this.makeEnding();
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
    } else if (role === "endTurn") {
      this.ending = (part as EndingPart | null) ?? undefined;
      this.endingReady = false;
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
  private loaded = false;

  private async loadChoices(): Promise<void> {
    this.loaded = true;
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
      if (name === null && OPTIONAL.has(role)) this.set(role, null);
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
  private endingReady = false;
  /** The open microphone's last eight seconds, as `listen` was given it, and how much of it there is. */
  private kept = new Float32Array(KEPT);
  private keptFor = 0;
  /** The open microphone's listener: one, kept while its sound keeps coming. */
  private live: Listener | null = null;

  /** Why each role's part isn't ready, where getting it ready failed. */
  private failed: Partial<Record<Role, string>> = {};

  /** Each role's part's state, whether voice is on, and how far a download has come. */
  async status(): Promise<EngineStatus> {
    const coming = this.on && Object.values(this.now).some((p) => p !== "ready");
    const all = [
      this.hearing,
      this.turn ?? undefined,
      this.speaking,
      this.speech,
      this.ending,
    ].reduce((sum, p) => sum + (p?.bytes ?? 0), 0);
    const progress = coming && all ? Math.min(0.99, (await bytesIn(this.dir)) / all) : null;
    const detect: PartState = !this.speech ? "ready" : this.speechReady ? "ready" : "none";
    const endTurn: PartState = !this.ending ? "ready" : this.endingReady ? "ready" : "none";
    const parts = {
      hear: this.now.hear,
      hearTurn: this.now.turn,
      speak: this.now.speak,
      detect,
      endTurn,
    };
    // The order they matter in: hearing first, then what makes it surer, then speaking.
    const roles: [Role, AnyPart | null | undefined][] = [
      ["hear", this.hearing],
      ["detect", this.speech],
      ["endTurn", this.ending],
      ["speak", this.speaking],
      ["hearTurn", this.turn],
    ];
    const downloads: Download[] = [];
    for (const [role, part] of roles) {
      const total = part?.bytes ?? 0;
      // A part with nothing to fetch is shown only when it can't run here: it says why.
      if (!part || (!total && !this.unavailable.has(role))) continue;
      const got = Math.min(total, this.got[role]?.got ?? 0);
      const error = this.failed[role];
      const state: Download["state"] =
        parts[role] === "ready"
          ? "here"
          : this.unavailable.has(role)
            ? "unavailable"
            : error
              ? "failed"
              : parts[role] === "getting" || got > 0
                ? "getting"
                : "waiting";
      downloads.push({
        role,
        label: part.label ?? part.name,
        got: state === "here" ? total : got,
        total,
        state,
        ...((state === "failed" || state === "unavailable") && error ? { error } : {}),
        ...(state === "failed" ? { retrying: this.on && this.tries <= 5 } : {}),
      });
    }
    return {
      on: this.on,
      progress,
      parts,
      errors: { ...this.failed },
      downloads,
      dir: this.dir,
    };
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
    await this.close();
    await rm(path.join(this.users, this.who), { force: true }).catch(() => undefined);
    // Another app on this computer still has voice on: its files stay for it.
    if ((await readdir(this.users).catch(() => [] as string[])).length) return;
    // Only what the parts fetched goes, each by its own hand: never the folder, which may be
    // anyone's, nor a part's files it can't say it fetched.
    const at = { dir: this.dir };
    for (const part of this.everyPart()) await part.remove?.(at).catch(() => undefined);
  }

  /** Every part this engine may have, chosen or not. */
  private everyPart(): AnyPart[] {
    return [...new Set(Object.values(this.pool).flat())];
  }

  /**
   * Let go of everything: fetches stop, loaded models are released, helper programs end. The
   * files stay. Voice comes back with `setOn(true)`.
   */
  async close(): Promise<void> {
    this.on = false;
    this.stop.abort();
    for (const own of this.fetches.values()) own.abort();
    this.fetches.clear();
    await this.getting?.catch(() => undefined);
    this.now = { hear: "none", speak: "none", turn: "none" };
    this.speechReady = false;
    this.endingReady = false;
    this.live = null;
    this.keptFor = 0;
    for (const part of this.everyPart()) await part.close?.().catch(() => undefined);
  }

  /** Get both parts ready, once, behind everything else; safe to call again. */
  fetchBehind(): Promise<void> {
    if (!this.on) return Promise.resolve();
    this.getting ??= Promise.all([
      this.make("hear", this.hearing),
      this.makeSpeech(),
      this.makeEnding(),
      this.make("speak", this.speaking),
      // The larger model comes after: voice works on the quick one until it is here.
      this.turn ? this.make("turn", this.turn) : Promise.resolve(),
    ])
      .then(() => {
        // A fetch that failed (the network dropped) is tried again in a while, a few times; a
        // part that can't run here at all isn't.
        const missing =
          (Object.keys(this.now) as (keyof VoiceStatus)[]).some(
            (k) => this.now[k] === "none" && !this.cannot.has(k),
          ) ||
          (!!this.speech && !this.speechReady && !this.unavailable.has("detect")) ||
          (!!this.ending && !this.endingReady && !this.unavailable.has("endTurn"));
        if (this.on && missing && this.tries++ < 5)
          setTimeout(() => void this.fetchBehind(), 30_000);
      })
      .finally(() => {
        this.getting = null;
      });
    return this.getting;
  }

  /** A part's state; with no part of its own for the turn, hearing's is the turn's too. */
  private mark(which: keyof VoiceStatus, part: PartState): void {
    const both = which === "hear" && !this.turn;
    this.now = { ...this.now, [which]: part, ...(both ? { turn: part } : {}) };
  }

  /** Whether `part` still has the place `which` is the state of: one switched away from says nothing. */
  private still(which: keyof VoiceStatus, part: AnyPart): boolean {
    const role = which === "turn" ? "hearTurn" : which;
    return this.current(role) === part;
  }

  /** A fetch's own signal: ended by switching the part away, or voice off. */
  private fetchSignal(part: AnyPart): AbortSignal {
    this.fetches.get(part)?.abort();
    const own = new AbortController();
    this.fetches.set(part, own);
    return AbortSignal.any([own.signal, this.stop.signal]);
  }

  private async make(which: keyof VoiceStatus, part: HearingPart | SpeakingPart): Promise<void> {
    // A try under way isn't a failure: its bar shows until it ends one way or the other.
    delete this.failed[ROLE_OF[which]];
    try {
      const signal = this.fetchSignal(part);
      const counter = { got: 0 };
      this.got[ROLE_OF[which]] = counter;
      await counted.run(counter, () =>
        part.ready({
          dir: this.dir,
          fetching: () => {
            if (this.still(which, part)) this.mark(which, "getting");
          },
          signal,
        }),
      );
      if (!signal.aborted && this.still(which, part)) {
        this.mark(which, "ready");
        delete this.failed[ROLE_OF[which]];
      }
    } catch (e) {
      if (!this.still(which, part)) return;
      this.mark(which, "none");
      if (this.on && !this.stop.signal.aborted) this.failed[ROLE_OF[which]] = why(e);
      if ((e as { permanent?: boolean } | null)?.permanent) {
        this.cannot.add(which);
        this.unavailable.add(ROLE_OF[which]);
      }
      if (!this.on) return;
      console.warn(`Voice couldn't get ${part.name} ready:`, e);
    }
  }

  /** Small and not shown in the status: until it is here, loudness stands in for it. */
  private async makeSpeech(): Promise<void> {
    const part = this.speech;
    delete this.failed.detect;
    try {
      const counter = { got: 0 };
      this.got.detect = counter;
      await counted.run(counter, () =>
        part?.ready({
          dir: this.dir,
          fetching: () => undefined,
          ...(part ? { signal: this.fetchSignal(part) } : {}),
        }),
      );
      if (part === this.speech) this.speechReady = !!part && !this.stop.signal.aborted;
      delete this.failed.detect;
    } catch (e) {
      if (this.on && part === this.speech) this.failed.detect = why(e);
      if ((e as { permanent?: boolean } | null)?.permanent) this.unavailable.add("detect");
      if (this.on)
        console.warn(`Voice couldn't get ${this.speech?.name ?? "its detector"} ready:`, e);
    }
  }

  /** Small and not shown in the status, as the detector: until it is here, a pause's length decides. */
  private async makeEnding(): Promise<void> {
    const part = this.ending;
    if (!part) return;
    delete this.failed.endTurn;
    try {
      const counter = { got: 0 };
      this.got.endTurn = counter;
      await counted.run(counter, () =>
        part.ready({
          dir: this.dir,
          fetching: () => undefined,
          signal: this.fetchSignal(part),
        }),
      );
      if (part === this.ending) this.endingReady = !this.stop.signal.aborted;
      delete this.failed.endTurn;
    } catch (e) {
      if (this.on && part === this.ending) this.failed.endTurn = why(e);
      if ((e as { permanent?: boolean } | null)?.permanent) this.unavailable.add("endTurn");
      if (this.on) console.warn(`Voice couldn't get ${part.name} ready:`, e);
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
    this.keep(pcm, fresh);
    if (!this.speech || !this.speechReady) return null;
    if (fresh || !this.live) this.live = this.speech.listener({ dir: this.dir });
    return this.live(pcm).catch(() => null);
  }

  /** The open microphone's sound kept, for `finished`: the last eight seconds of it. */
  private keep(pcm: Float32Array, fresh: boolean): void {
    if (fresh) this.keptFor = 0;
    const take = pcm.subarray(Math.max(0, pcm.length - KEPT));
    this.kept.copyWithin(0, take.length);
    this.kept.set(take, KEPT - take.length);
    this.keptFor = Math.min(KEPT, this.keptFor + take.length);
  }

  /**
   * How sure it is (0 to 1) that the person has finished, by the sound of the open microphone's
   * last `ms` as `listen` was given it: the turn so far. Null when that can't be told.
   */
  async finished({ ms }: { ms: number }): Promise<number | null> {
    const part = this.ending;
    if (!part || !this.endingReady || this.keptFor === 0) return null;
    const take = Math.min(this.keptFor, Math.max(0, Math.round((ms / 1000) * RATE)));
    if (!take) return null;
    return part.finished(this.kept.slice(KEPT - take), { dir: this.dir }).catch(() => null);
  }

  /** Voice mode was started: the models that hear are loaded now, not at the first words. */
  async warm(): Promise<void> {
    const at = { dir: this.dir };
    if (this.endingReady) await this.ending?.warm?.(at).catch(() => undefined);
    if (this.now.hear === "ready") await this.hearing.warm?.(at).catch(() => undefined);
    if (this.now.turn === "ready") await this.turn?.warm?.(at).catch(() => undefined);
  }

  /** What was said, from sound at 16 kHz; empty when nothing was, or hearing isn't ready. */
  async hear(
    pcm: Float32Array,
    { turn = false, soFar }: { turn?: boolean; soFar?: (words: string) => void } = {},
  ): Promise<string> {
    if (this.now.hear !== "ready") return "";
    // No voice in it, no words: given a murmur, hearing makes them up ("Thank you."). With a
    // voice, only the voice is heard, not the quiet around it.
    let sound = pcm;
    if (this.speech && this.speechReady) {
      const sure = await this.speech
        .listener({ dir: this.dir })(pcm)
        .catch(() => null);
      if (sure && !hasSpeech(sure)) return "";
      if (sure) sound = voiceOnly(pcm, sure);
    }
    const part = turn && this.turn && this.now.turn === "ready" ? this.turn : this.hearing;
    return part.hear(sound, { dir: this.dir, ...(soFar ? { soFar } : {}) });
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
