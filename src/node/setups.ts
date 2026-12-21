import { appleSpeech } from "./models/apple.ts";
import { cloudChoices } from "./models/cloud.ts";
import { firstOf } from "./first-of.ts";
import { moonshine } from "./models/moonshine.ts";
import { parakeet } from "./models/parakeet.ts";
import { phonon, PTTS_BUILDS } from "./models/phonon.ts";
import { silero } from "./models/silero.ts";
import { smartTurn } from "./models/smart-turn.ts";
import { systemVoice } from "./models/system-voice.ts";
import type { EngineOptions } from "./engine.ts";

/**
 * Which models voice starts with: all of them, or fewer to download for a few more misheard
 * words or a plainer voice. Every part stays offered, so any one can be changed later.
 */
export type Setup = "recommended" | "smaller" | "lightest";

/** Whether Phonon has a runner for this computer (none on Linux yet). */
const phononRuns = () => `${process.platform}-${process.arch}` in PTTS_BUILDS;

/**
 * The setups as this computer has them. Where Phonon has no runner, the computer's own voice
 * speaks in each, so Lightest is Smaller: it is still taken by --setup, but not offered.
 */
export const SETUPS: readonly { setup: Setup; label: string; about: string; offered: boolean }[] =
  phononRuns()
    ? [
        {
          setup: "recommended",
          label: "Recommended",
          about: "every model; Parakeet hears turns surely, Phonon speaks",
          offered: true,
        },
        {
          setup: "smaller",
          label: "Smaller",
          about: "no Parakeet: short commands are misheard more often",
          offered: true,
        },
        {
          setup: "lightest",
          label: "Lightest",
          about: "no Parakeet, and your computer's own voice speaks",
          offered: true,
        },
      ]
    : [
        {
          setup: "recommended",
          label: "Recommended",
          about: "every model; Parakeet hears turns surely, the system voice speaks",
          offered: true,
        },
        {
          setup: "smaller",
          label: "Smaller",
          about: "no Parakeet: short commands are misheard more often",
          offered: true,
        },
        { setup: "lightest", label: "Lightest", about: "the same as Smaller here", offered: false },
      ];

/** What a packaged app gives the default parts: its own runtime and helper, and no services. */
export type PartsOptions = {
  /** The ONNX runtime the models load, by name or path; `onnxruntime-node` when left out. */
  runtime?: string;
  /** Which part hears as the person talks: Moonshine (default), or Apple speech on macOS 26
   * and later, with Moonshine where it can't run. The other is offered as a choice. */
  hear?: "moonshine" | "apple";
  /** A built Apple speech helper, for an app that can't build it (no Xcode tools). */
  appleProgram?: string;
  /** Offer the services whose keys are set (true); false for local parts only. */
  cloud?: boolean;
};

/** The engine's parts for a setup: the chosen ones, and the rest offered as choices. */
export function partsFor(
  setup: Setup,
  o: PartsOptions = {},
): Pick<EngineOptions, "hear" | "hearTurn" | "speak" | "detect" | "endTurn" | "choices"> {
  const runtime = o.runtime ? { runtime: o.runtime } : {};
  const turn = parakeet(runtime);
  const natural = phononRuns() ? phonon() : null;
  const plain = systemVoice();
  const speak = setup === "lightest" || !natural ? plain : natural;
  const other = speak === plain ? natural : plain;
  // Services whose keys are set are offered too, never chosen by themselves.
  const none = { hear: [], speak: [] };
  const cloud = o.cloud === false ? none : cloudChoices();
  const turnCloud = o.cloud === false ? none : cloudChoices();
  const mac = process.platform === "darwin";
  const apple = () => appleSpeech(o.appleProgram ? { program: o.appleProgram } : {});
  const appleFirst = mac && o.hear === "apple";
  return {
    hear: appleFirst ? firstOf([apple(), moonshine(runtime)]) : moonshine(runtime),
    ...(setup === "recommended" ? { hearTurn: turn } : {}),
    speak,
    detect: silero(runtime),
    endTurn: smartTurn(runtime),
    choices: {
      // With Apple first, Moonshine is already its fallback, under the same name.
      hear: [...(mac && !appleFirst ? [apple()] : []), ...cloud.hear],
      hearTurn: [...(setup === "recommended" ? [] : [turn]), ...turnCloud.hear],
      speak: [...(other ? [other] : []), ...cloud.speak],
    },
  };
}

/** About how much each setup downloads on this computer. */
export function setupBytes(setup: Setup): number {
  const p = partsFor(setup);
  return [p.hear, p.hearTurn, p.speak, p.detect, p.endTurn].reduce(
    (sum, part) => sum + (part?.bytes ?? 0),
    0,
  );
}
