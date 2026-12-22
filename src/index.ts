/**
 * Voice conversations, for a page: the turn-taking loop (`Conversation`), what it is given (an
 * `Engine` that hears and speaks, an `Agent` that answers), and ways to reach both elsewhere
 * (`remoteEngine`, `remoteAgent`). The models run in Node: `@heyanurai/voice/node`.
 */
export { Conversation, audioDevices } from "./conversation.ts";
export type { Clip, ConversationAudio, Playing } from "./conversation-audio.ts";
export type {
  Agent,
  Answer,
  AudioDevice,
  ConversationEvent,
  ConversationOptions,
  ConversationState,
  Engine,
  FinishedOptions,
  HearOptions,
  ListenOptions,
  Message,
  Phase,
  ReplyEvent,
  SpeakOptions,
  Turn,
} from "./types.ts";
export {
  remoteAgent,
  remoteEngine,
  type EngineCall,
  type EngineWire,
  type RemoteEngine,
  type RemoteEngineOptions,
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
