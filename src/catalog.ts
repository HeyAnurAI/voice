/**
 * What an engine says of itself, the same in Node and on a page: its state, its models
 * and its voices. Types only.
 */

export type VoicePart = "ready" | "getting" | "none";
/** `turn` is the surer model a turn is acted on: until it is here, the quick one hears turns too. */
export type VoiceStatus = { hear: VoicePart; speak: VoicePart; turn: VoicePart };
/** With the switch, and how much of the download is here (0 to 1) while it comes. */
export type VoiceNow = VoiceStatus & { on: boolean; progress: number | null };

/** The engine's four places for a part. `hearTurn` and `detect` may be empty. */
export type Role = "hear" | "hearTurn" | "speak" | "detect";

/** A role's parts, as a picker shows them. */
export type RoleModels = {
  /** The chosen part's name; null for none, where the role may be empty. */
  chosen: string | null;
  /** Whether it may be empty: the turn heard by `hear`, voices told by loudness. */
  optional: boolean;
  /** The chosen part: ready, its files coming, or not ready. */
  state: VoicePart;
  options: {
    name: string;
    label: string;
    about?: string;
    licence?: string;
    /** About how much it fetches. */
    bytes?: number;
    /** Whether its files are here; null when the part can't say. */
    here: boolean | null;
  }[];
};
export type Models = Record<Role, RoleModels>;

/** One of a speaking part's voices. */
export type VoiceInfo = {
  /** What `voice` is given to choose it. */
  name: string;
  /** How it sounds, in a few words: "American, confident". */
  about?: string;
  /** Its language, as a BCP 47 tag: "en". */
  language?: string;
};
