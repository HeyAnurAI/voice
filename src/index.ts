/**
 * Voice conversations, for a page: the turn-taking loop (`Conversation`), what it is
 * given (an `Engine` that hears and speaks, an `Agent` that answers), and the word
 * rules it runs on. The models themselves run in Node: `@heyanurai/voice/node`.
 */
export {
  Conversation,
  audioDevices,
  type AudioDevice,
  type ConversationEvent,
  type Message,
  type Agent,
  type Answer,
  type ConversationOptions,
  type ConversationState,
  type Engine,
  type HearOptions,
  type ListenOptions,
  type Measures,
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
  Models,
  Role,
  RoleModels,
  VoiceInfo,
  VoiceNow,
  VoicePart,
  VoiceStatus,
} from "./catalog.ts";
export { ReplyFeed } from "./feed.ts";
export { FILLERS } from "./fillers.ts";
export { localCommand, type LocalCommand } from "./local.ts";
export type { TurnNumbers } from "./timing.ts";
export {
  closing,
  firstClause,
  interrupts,
  madeUp,
  namesFixed,
  sentencesIn,
  spokenText,
  unfinished,
} from "./text.ts";
export {
  PHONON_VOICES,
  DEFAULT_PHONON_VOICE,
  phononVoice,
  type PhononVoice,
} from "./phonon-voices.ts";
