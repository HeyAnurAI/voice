/**
 * Voice in Node: the engine that runs the parts, the parts that come with it, and
 * ways to reach it from a page (calls.ts) or another process (stdio.ts).
 */
export {
  VoiceEngine,
  type EngineOptions,
  type VoicePart,
  type VoiceStatus,
  type VoiceNow,
} from "./engine.ts";
export type {
  DetectingPart,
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
export { silero, hasSpeech, VOICED } from "./silero.ts";
export { moonshine, MOONSHINE_DIR } from "./moonshine.ts";
export { parakeet } from "./parakeet.ts";
export { phonon } from "./phonon.ts";
export { appleSpeech, preferApple } from "./apple.ts";
