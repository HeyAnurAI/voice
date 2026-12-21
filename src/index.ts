/**
 * Voice conversations, for a page: the turn-taking loop (`Conversation`), what it is given (an
 * `Engine` that hears and speaks, an `Agent` that answers), and ways to reach both elsewhere
 * (`remoteEngine`, `remoteAgent`). The models run in Node: `@heyanurai/voice/node`.
 */
export {
  Conversation,
  audioDevices,
  type Agent,
  type Answer,
  type AudioDevice,
  type ConversationEvent,
  type ConversationOptions,
  type ConversationState,
  type Engine,
  type FinishedOptions,
  type HearOptions,
  type ListenOptions,
  type Message,
  type Phase,
  type ReplyEvent,
  type SpeakOptions,
  type Turn,
} from "./conversation.ts";
export {
  remoteAgent,
  remoteEngine,
  type EngineCall,
  type EngineWire,
  type RemoteEngine,
} from "./remote.ts";
export type {
  Download,
  EngineStatus,
  Models,
  PartState,
  Role,
  RoleModels,
  VoiceInfo,
} from "./catalog.ts";
export { ReplyFeed } from "./feed.ts";
export { FILLERS } from "./fillers.ts";
export type { LocalCommand } from "./local.ts";
export type { TurnNumbers } from "./timing.ts";
/** For a reply said elsewhere: its text as it should sound, cut into sentences; names put right. */
export { BACKCHANNELS, namesFixed, sentencesIn, spokenText } from "./text.ts";
export {
  PHONON_VOICES,
  DEFAULT_PHONON_VOICE,
  phononVoice,
  type PhononVoice,
} from "./phonon-voices.ts";
