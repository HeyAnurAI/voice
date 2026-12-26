/**
 * Voice in Node: the engine that runs the models, the models that come with this package,
 * the server and agents behind `npx voice`, and ways to reach the engine from a page
 * (`engineCalls`) or another process (`serveStdio`).
 */
export { VoiceEngine, defaultVoiceDir, type EngineOptions } from "./engine.ts";
export type { Download, EngineStatus, Models, PartState, Role, RoleModels } from "../catalog.ts";
export type {
  DetectingPart,
  EndingPart,
  HearContext,
  HearingPart,
  Listener,
  PartContext,
  PartDetails,
  ReadyContext,
  SpeakContext,
  SpeakingPart,
  VoiceInfo,
} from "./parts.ts";
export { appleSpeech } from "./models/apple.ts";
export { moonshine } from "./models/moonshine.ts";
export { parakeet } from "./models/parakeet.ts";
export { phonon, type PhononOptions, type PhononVoiceFile } from "./models/phonon.ts";
export { silero } from "./models/silero.ts";
export { smartTurn } from "./models/smart-turn.ts";
export { firstOf } from "./first-of.ts";
export { systemVoice } from "./models/system-voice.ts";
export {
  cloudChoices,
  cartesiaHearing,
  cartesiaSpeech,
  deepgramHearing,
  elevenLabsSpeech,
  openaiHearing,
  openaiSpeech,
  type CloudOptions,
} from "./models/cloud.ts";
export { SETUPS, setupBytes, type PartsOptions, type Setup } from "./setups.ts";
export type { Microphone } from "./microphone.ts";
export { engineCalls } from "./calls.ts";
export { localEngine } from "./local-engine.ts";
export { StreamAudio, type StreamAudioOptions } from "./stream-audio.ts";
export { voiceCommands } from "./testing.ts";
export { makeWavs, type MakeWavsOptions, type WavVoice } from "./wavs.ts";
export { serveStdio } from "./stdio.ts";
export {
  serve,
  defaultEngine,
  type DefaultEngineOptions,
  type ServeOptions,
  type VoiceServer,
} from "./server.ts";
export {
  isTwilios,
  twilioCalls,
  type CallConversation,
  type CallSocket,
  type PhoneCall,
  type TwilioCalls,
  type TwilioCallsOptions,
} from "./twilio.ts";
export { commandAgent } from "./command.ts";
export {
  claudeCodeAgent,
  codexAgent,
  echoAgent,
  installedAgents,
  type AgentChoice,
  type AgentModel,
} from "./agents.ts";
