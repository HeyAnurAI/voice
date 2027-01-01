/**
 * Who has the floor: when the person has begun, when their turn is over, and when they are
 * talking over a reply. Given the sound's level and the time, it says what to do next, and is
 * told what came of it. It has no microphone, clock or model of its own, so the conversation
 * and the evals' replay (scripts/turn-bench.ts) run the same rules, and a test can too.
 */
import { Heard } from "./heard.ts";
import { interrupts, ownWords, words } from "./text.ts";
import {
  ASK_MS,
  BEFORE_MS,
  BEGUN_MS,
  CAPTION_MS,
  DROPPED_MS,
  MID_MS,
  PAUSE_MS,
  STILL_MS,
  TICK_MS,
  VOICELESS_MS,
  turnWait,
} from "./turn-end.ts";

/** How often, while a reply is said, the microphone is listened to for the person talking over it. */
const OVER_MS = 500;
/** How much of the recording is heard when checking whether the person is talking over a reply. */
export const OVER_TAIL_S = 4;
/** Sound over a reply this long gone: the person isn't talking over it, and any more is new. */
const OVER_QUIET_MS = 700;
/** How long a turn may go on, whatever is heard. */
const LONGEST_MS = 30_000;
/** How long a recording with nothing said in it grows before it is started over. */
const QUIET_RECORDING_MS = 12_000;

/** What the sound is now: its level (RMS, 0 to 1), and when, in milliseconds on any one clock. */
type Now = { level: number; now: number };

/** Whether the turn sounds finished, asked once the sound dropped (`at`); `sure` comes later. */
export type Verdict = { readonly at: number; sure?: number | null };
/** The turn heard ahead, from the moment the sound dropped (`at`, the last loud moment it follows). */
export type TurnHearing = { readonly at: number; text?: string };

/** What to do after a look at the sound, in this order. */
export type Listened = {
  /** Ask whether the last `ms` sound finished, and put the answer in `verdict.sure`. */
  ask?: { verdict: Verdict; ms: number };
  /** Hear the turn so far, surely, and put its words in `text`. */
  hear?: TurnHearing;
  /**
   * - `end`: the turn is over.
   * - `caption`: hear the words so far, then `captioned`.
   * - `glimpse`: nothing rose clear of the room's hum, but there may be words in it: hear them,
   *   then `captioned`, and `glimpsed` if there are.
   * - `restart`: nothing said for a while: start the recording over.
   */
  then?: "end" | "caption" | "glimpse" | "restart";
};

export type TurnTakingOptions = {
  /** How much longer a line that stops mid-thought is waited on, to replay another wait. */
  midMs?: number;
  /** Under this, a turn sounds unfinished enough to wait as mid-thought, to replay another. */
  holdBelow?: number;
  /** How long after the sound drops a turn that sounds finished is over, to replay another. */
  finishedMs?: number;
  /** How much longer a line ending on a number or a letter is waited on, to replay another. */
  numberMs?: number;
  /** Whether a line that stops mid-thought by its words is waited on, to replay a rule without. */
  words?: boolean;
  /** How soon after the sound drops the engine is asked whether the turn sounds finished, to replay another. */
  askMs?: number;
};

export class TurnTaking {
  /** What the voice detector has said; without its answers, loudness decides. */
  readonly heardBy = new Heard();

  // The turn being heard.
  private begun = false;
  private begunAt = 0;
  private loudFor = 0;
  private loudAt = 0;
  private recordedFrom = 0;
  private floor = 0.008;
  private captioning = false;
  private lastCaption = 0;
  private text = "";
  /** Since when the words heard have been the same, and the loudest the turn has been. */
  private sameSince = 0;
  private peak = 0;
  private hearing: TurnHearing | null = null;
  private verdict: Verdict | null = null;

  // The person over a reply.
  private checking = false;
  private lastOverCheck = 0;
  /** When there was last sound over the reply, and when it began, after a quiet. */
  private overAt = 0;
  private overFrom = 0;
  /** When the person's own words were last heard under a reply. */
  private ownAt = 0;

  /** While it works: whether the person has spoken, and when they last did. */
  private overWork = { spoke: false, at: 0, checking: false };

  // Not a parameter property: Node runs this file as it is for the evals, which can't have one.
  private readonly o: TurnTakingOptions;

  constructor(options: TurnTakingOptions = {}) {
    this.o = options;
  }

  /** Whether the person has begun a turn. */
  get spoke(): boolean {
    return this.begun;
  }
  /** When there was last sound that counts. */
  get lastLoud(): number {
    return this.loudAt;
  }
  /** The turn's words so far. */
  get lastHeard(): string {
    return this.text;
  }
  /** When the recording now being listened to began. */
  get recordingSince(): number {
    return this.recordedFrom;
  }
  /**
   * When the quiet that ended the turn began. The detector's word stands for 200 ms: it began
   * with the voice's last sound, not after that.
   */
  get quietFrom(): number {
    const voice = this.heardBy.lastVoice;
    return this.loudAt - voice < 250 ? Math.min(voice, this.loudAt) : this.loudAt;
  }

  /** A fresh recording: what is heard from here is the next turn. */
  recording(now: number): void {
    this.recordedFrom = now;
    this.begun = false;
    this.loudFor = 0;
    this.text = "";
    this.peak = 0;
    this.sameSince = now;
  }

  /** The microphone is closed: nothing heard before belongs to what it hears next. */
  closed(): void {
    this.heardBy.clear();
    this.begun = false;
    this.hearing = null;
    this.verdict = null;
  }

  /** Whether the level rises clear of the room's hum. */
  private rises(level: number): boolean {
    return level > Math.max(0.01, this.floor * 2.2);
  }

  /** A look at the sound while listening, each `TICK_MS`. */
  listen({
    level,
    now,
    pauseMs = PAUSE_MS,
    asks,
  }: Now & {
    /** How long without sound ends a turn. */
    pauseMs?: number | undefined;
    /** Whether it can be asked if a turn sounds finished: without it, the pause decides. */
    asks: boolean;
  }): Listened {
    // The room's own hum: followed down at once and up slowly, so a fan, or a microphone
    // that turns itself up in the quiet, doesn't pass for a voice that never stops.
    if (level < this.floor) this.floor = this.floor * 0.5 + level * 0.5;
    else if (level < this.floor * 4) this.floor += (level - this.floor) * 0.004;
    this.peak = Math.max(this.peak, level);
    const told = this.heardBy.answering(now);
    if (this.loud(this.rises(level), told, now)) {
      this.loudFor += TICK_MS;
      this.loudAt = now;
      if (this.loudFor >= BEGUN_MS && !this.begun) {
        this.begun = true;
        this.begunAt = now;
      }
    } else if (!this.begun) this.loudFor = 0;
    if (!this.begun) return this.waitForOne(told, now);

    const next: Listened = {};
    const quiet = now - this.loudAt;
    // Whether they've finished, by the sound of it: the voice falls at the end of a question and
    // hangs mid-thought. Asked once the sound drops; the pause decides until it answers.
    if (asks && quiet > (this.o.askMs ?? ASK_MS) && this.verdict?.at !== this.loudAt) {
      this.verdict = { at: this.loudAt };
      next.ask = { verdict: this.verdict, ms: now - this.begunAt + BEFORE_MS };
    }
    // The sound has dropped: the turn's hearing starts now, so that if this is the pause it is
    // mostly done by the time the pause is long enough to act on. Where the engine is asked
    // whether it sounds finished, it starts with that question, not after its answer: a turn
    // that sounds finished ends as soon as it is heard. If they go on, it is dropped.
    const asked = this.verdict?.at === this.loudAt;
    if ((quiet > DROPPED_MS || asked) && this.hearing?.at !== this.loudAt)
      next.hear = this.hearing = { at: this.loudAt };
    if (this.over(now, pauseMs)) next.then = "end";
    // No captions once the sound has dropped: nothing new is being said, and they slow the turn's hearing.
    else if (!this.captioning && quiet < DROPPED_MS && now - this.lastCaption > CAPTION_MS) {
      this.captioning = true;
      this.lastCaption = now;
      next.then = "caption";
    }
    return next;
  }

  /**
   * A turn begins with a voice, where the detector can say, and with loudness where it can't
   * yet. Once begun, the sound dropping is the pause, told at once; a quiet voice keeps it
   * going, and sound that is nobody's (a fan, music) doesn't.
   */
  private loud(sound: boolean, told: boolean, now: number): boolean {
    if (!this.begun) return told ? this.heardBy.begun(now) : sound;
    // Its answers come late while words are heard: its last word on the sound stands a while.
    if (!this.heardBy.answering(now, 3000)) return sound;
    return (
      (sound && this.heardBy.voiceless(this.begunAt) < VOICELESS_MS) ||
      this.heardBy.voiceWithin(now, 200)
    );
  }

  /** Nobody has begun: sound that never rose clear of the hum may still be words, now and then. */
  private waitForOne(told: boolean, now: number): Listened {
    if (this.captioning) return {};
    if (!told && now - this.lastCaption > 2000 && this.peak > this.floor * 1.5) {
      this.captioning = true;
      this.lastCaption = now;
      return { then: "glimpse" };
    }
    // Long quiet: start the recording over, so a turn doesn't begin with a minute of nothing.
    return now - this.recordedFrom > QUIET_RECORDING_MS ? { then: "restart" } : {};
  }

  /**
   * The turn ends at a pause in the sound, at once where it sounds finished, later mid-thought
   * ("tell me more about…"); or when the words have stopped changing, which holds in a noisy
   * room where the sound never drops; or after half a minute, whatever is heard.
   */
  private over(now: number, pauseMs: number): boolean {
    const { midMs, holdBelow, finishedMs, numberMs, words } = this.o;
    const wait = turnWait({
      pauseMs,
      heard: this.text,
      // The turn's own hearing, to its pause: captions may not have the last words yet. Heard as
      // nothing, so soon after the last word, it isn't believed: the pause decides.
      heardAll: this.hearing?.at === this.loudAt && !!this.hearing.text?.trim(),
      sure: this.verdict?.at === this.loudAt ? this.verdict.sure : undefined,
      ...(midMs !== undefined ? { midMs } : {}),
      ...(holdBelow !== undefined ? { holdBelow } : {}),
      ...(finishedMs !== undefined ? { finishedMs } : {}),
      ...(numberMs !== undefined ? { numberMs } : {}),
      ...(words !== undefined ? { words } : {}),
    });
    return (
      now - this.loudAt > wait ||
      (this.text !== "" && now - this.sameSince > STILL_MS + MID_MS) ||
      now - this.begunAt > LONGEST_MS
    );
  }

  /** Hearing asked for by `caption` or `glimpse` is done, whatever it heard. */
  captioned(): void {
    this.captioning = false;
  }

  /** There were words in sound that never rose clear of the hum: a turn has begun. */
  glimpsed(now: number): void {
    this.begun = true;
    this.begunAt = this.loudAt = now;
  }

  /** The words so far, heard again: how many letters of them two hearings agree on. */
  caption(text: string, now: number): number {
    const before = this.text.split(" ");
    const after = text.split(" ");
    let same = 0;
    while (same < after.length - 1 && plain(before[same]) === plain(after[same])) same += 1;
    this.heard(text, now);
    return after.slice(0, same).join(" ").length;
  }

  /** The turn's words as heard now. */
  heard(text: string, now: number): void {
    if (words(text).join(" ") !== words(this.text).join(" ")) this.sameSince = now;
    this.text = text;
  }

  /** Whether this hearing is still the turn's: nothing has been said since it began. */
  isLatest(hearing: TurnHearing): boolean {
    return this.hearing?.at === hearing.at;
  }

  /** The turn is over and being acted on: what was asked about it is done with. */
  ended(): void {
    this.hearing = null;
    this.verdict = null;
  }

  /** The person has the floor already, mid-word: `heard` is what they have said, where it is known. */
  took(now: number, heard?: string): void {
    this.begun = true;
    this.begunAt = this.loudAt = this.sameSince = now;
    if (heard !== undefined) this.text = heard;
  }

  /**
   * A look at the sound while a reply is said. Loudness can't tell the person from the reply
   * coming back through the speakers (it was tried: with real speakers nothing short of shouting
   * got through). So when the microphone has sound in it, what it holds is heard, by the surer
   * model, and it is their words that interrupt (`talkedOver`). Null while one is being heard.
   */
  overReply({ level, now }: Now): {
    /** The reply's voice is turned down, as a person's drops when someone starts to speak. */
    down: boolean;
    /** Hear the last `OVER_TAIL_S`, then `overChecked`. */
    check: boolean;
  } | null {
    if (this.checking) return null;
    // Sound, or a voice the detector heard under it: echo cancelling leaves little of either.
    if (this.rises(level) || this.heardBy.voiceWithin(now, 300)) {
      if (now - this.overAt > OVER_QUIET_MS) this.overFrom = now;
      this.overAt = now;
    }
    const since = now - this.overAt;
    const check = since <= OVER_QUIET_MS && now - this.lastOverCheck >= OVER_MS;
    if (check) {
      this.lastOverCheck = now;
      this.checking = true;
    }
    return { down: since < OVER_QUIET_MS, check };
  }

  /** What was heard over a reply is known, or isn't wanted any more. */
  overChecked(): void {
    this.checking = false;
  }

  /**
   * Whether what was heard over a reply stops it: two words of their own, not the reply's
   * (`echo`) and not "okay"; or "stop" or "wait" alone.
   */
  talkedOver(
    heard: string,
    echo: string,
    listening: { backchannels: readonly string[] },
    now: number,
  ): boolean {
    // A word of their own, though not enough to stop it: they may be starting as it ends.
    if (ownWords(heard, echo, listening).length) this.ownAt = now;
    return interrupts(heard, echo, listening);
  }

  /** Whether they were just talking over the reply, for when it ends by itself. */
  talkingOver(now: number): boolean {
    return now - this.ownAt < 1500;
  }

  /** Where their words over a reply start: when the sound began, within the last seconds heard. */
  wordsFrom(now: number): number {
    return Math.max(this.overFrom - 300, now - OVER_TAIL_S * 1000);
  }

  /** A look at the sound while it works: whether something was said, to hear it, then `workChecked`. */
  whileWorking({ level, now }: Now): boolean {
    if (this.overWork.checking) return false;
    const voice = this.heardBy.answering(now)
      ? this.heardBy.voiceWithin(now, 200)
      : this.rises(level);
    if (voice) this.overWork = { spoke: true, at: now, checking: false };
    if (!this.overWork.spoke || now - this.overWork.at < 500) return false;
    this.overWork = { spoke: false, at: 0, checking: true };
    return true;
  }

  workChecked(): void {
    this.overWork.checking = false;
  }
}

/** A word without its case and marks, to compare two hearings of it. */
const plain = (word: string | undefined) => word?.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
