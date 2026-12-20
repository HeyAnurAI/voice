/**
 * Voice in Node: the engine that runs the parts, the parts that come with it, and
 * ways to reach it from a page (calls.ts) or another process (stdio.ts).
 */
export {
  VoiceEngine,
  defaultVoiceDir,
  type EngineOptions,
  type VoicePart,
  type VoiceStatus,
  type VoiceNow,
} from "./engine.ts";
export type { Models, Role, RoleModels } from "../catalog.ts";
export type {
  DetectingPart,
  PartDetails,
  VoiceInfo,
  HearContext,
  HearingPart,
  Listener,
  PartContext,
  ReadyContext,
  SpeakContext,
  SpeakingPart,
} from "./parts.ts";
export { engineCalls, pcmFrom } from "./calls.ts";
export { serveStdio } from "./stdio.ts";
export { fetchTo, has, bytesIn } from "./fetch-to.ts";
export { hasSpeech, VOICED } from "./parts.ts";
export { silero } from "./models/silero.ts";
export { moonshine, MOONSHINE_DIR } from "./models/moonshine.ts";
export { parakeet } from "./models/parakeet.ts";
export { phonon } from "./models/phonon.ts";
export { appleSpeech, preferApple } from "./models/apple.ts";
export { serve, defaultEngine, type ServeOptions, type VoiceServer } from "./server.ts";
export { commandAgent } from "./command.ts";
export {
  claudeCodeAgent,
  codexAgent,
  echoAgent,
  installedAgents,
  type AgentChoice,
  type AgentModel,
} from "./agents.ts";
