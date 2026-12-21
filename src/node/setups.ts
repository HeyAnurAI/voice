import { appleSpeech } from "./models/apple.ts";
import { cloudChoices } from "./models/cloud.ts";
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

/** The engine's parts for a setup: the chosen ones, and the rest offered as choices. */
export function partsFor(
  setup: Setup,
): Pick<EngineOptions, "hear" | "hearTurn" | "speak" | "detect" | "endTurn" | "choices"> {
  const turn = parakeet();
  const natural = phononRuns() ? phonon() : null;
  const plain = systemVoice();
  const speak = setup === "lightest" || !natural ? plain : natural;
  const other = speak === plain ? natural : plain;
  // Services whose keys are set are offered too, never chosen by themselves.
  const cloud = cloudChoices();
  return {
    hear: moonshine(),
    ...(setup === "recommended" ? { hearTurn: turn } : {}),
    speak,
    detect: silero(),
    endTurn: smartTurn(),
    choices: {
      hear: [...(process.platform === "darwin" ? [appleSpeech()] : []), ...cloud.hear],
      hearTurn: [...(setup === "recommended" ? [] : [turn]), ...cloudChoices().hear],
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
