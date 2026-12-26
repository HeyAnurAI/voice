/**
 * What an engine says of itself, the same in Node and on a page: its state, its models
 * and its voices. Types only.
 */

/** A part's state: ready, its files coming, or not ready. */
export type PartState = "ready" | "getting" | "none";

/** The engine as a page shows it. */
export type EngineStatus = {
  on: boolean;
  /** How much of a download is here (0 to 1) while one comes; null otherwise. */
  progress: number | null;
  /**
   * Each role's part. Until `hearTurn`'s is ready, `hear`'s hears turns too; a role left empty
   * is "ready", as there is nothing to wait for.
   */
  parts: Record<Role, PartState>;
  /** Why a role's part isn't ready, where getting it ready failed. */
  errors: Partial<Record<Role, string>>;
  /** Each part that fetches files, and how far its download has come. */
  downloads: Download[];
  /** The folder the files are kept in. */
  dir: string;
};

/** One part's download, for a progress bar. */
export type Download = {
  role: Role;
  /** The part's name for people: "Parakeet TDT 0.6B". */
  label: string;
  /** Bytes fetched by this run so far, and about how many the part fetches in all. */
  got: number;
  total: number;
  /**
   * Not started, coming, here, failed (`error` says why; `retrying` whether it is tried again),
   * or unavailable: it can't run on this computer (`error` says why), and isn't tried again.
   */
  state: "waiting" | "getting" | "here" | "failed" | "unavailable";
  error?: string;
  retrying?: boolean;
};

/** The engine's places for a part. `hearTurn`, `detect` and `endTurn` may be empty. */
export type Role = "hear" | "hearTurn" | "speak" | "detect" | "endTurn";

/** A role's parts, as a picker shows them. */
export type RoleModels = {
  /** The chosen part's name; null for none, where the role may be empty. */
  chosen: string | null;
  /** Whether it may be empty: the turn heard by `hear`, voices told by loudness, turns ended by a pause. */
  optional: boolean;
  /** The chosen part's state. */
  state: PartState;
  options: {
    name: string;
    label: string;
    about?: string;
    licence?: string;
    /** The service it sends to; nothing for a part on this computer. */
    sendsTo?: string;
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
  /** Why it can't speak now, for a voice of the app's own whose file is missing or broken. */
  error?: string;
};
