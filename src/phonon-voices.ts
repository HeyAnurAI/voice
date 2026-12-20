/**
 * The voices Phonon speaks in (phonon.ts): its English ones, by the names its makers
 * gave them, each with a word or two on how it sounds (ours, from their notes). A
 * voice's file is fetched the first time it speaks.
 */
export type PhononVoice = { name: string; accent: "American" | "British"; sounds: string };

export const PHONON_VOICES: readonly PhononVoice[] = [
  { name: "Harper", accent: "American", sounds: "Confident, friendly" },
  { name: "Zoey", accent: "American", sounds: "Playful, upbeat" },
  { name: "Juniper", accent: "American", sounds: "Cheerful, personable" },
  { name: "Everly", accent: "American", sounds: "Soft, relaxed" },
  { name: "Hadley", accent: "American", sounds: "Even, kind" },
  { name: "Delia", accent: "American", sounds: "Low, direct" },
  { name: "Easton", accent: "American", sounds: "Punchy, crisp" },
  { name: "Micah", accent: "American", sounds: "Bright, energetic" },
  { name: "Trevor", accent: "American", sounds: "Lively, resonant" },
  { name: "Russell", accent: "American", sounds: "Driven, encouraging" },
  { name: "Preston", accent: "American", sounds: "Focused, steady" },
  { name: "Miles", accent: "American", sounds: "Resonant, decisive" },
  { name: "Maeve", accent: "British", sounds: "Attentive, quick" },
  { name: "Freya", accent: "British", sounds: "Glossy, bubbly" },
  { name: "Pippa", accent: "British", sounds: "Confident, upbeat" },
  { name: "Elodie-Rose", accent: "British", sounds: "Sharp, enthusiastic" },
  { name: "Imogen", accent: "British", sounds: "Friendly, easy" },
  { name: "Lottie", accent: "British", sounds: "Brisk, to the point" },
  { name: "Bryony", accent: "British", sounds: "Rich, relaxed" },
  { name: "Alfie", accent: "British", sounds: "Punchy, forward" },
  { name: "Hugh", accent: "British", sounds: "Soft, sincere" },
  { name: "Edwin", accent: "British", sounds: "Tidy, firm" },
  { name: "Spencer", accent: "British", sounds: "Light, patient" },
  { name: "Toby", accent: "British", sounds: "Helpful, quick" },
  { name: "Teddy", accent: "British", sounds: "Quick, firm" },
];

export const DEFAULT_PHONON_VOICE = "Harper";

/** A name Phonon has a voice for; anything else is its default. */
export const phononVoice = (name: string | null | undefined): string =>
  PHONON_VOICES.some((v) => v.name === name) ? (name as string) : DEFAULT_PHONON_VOICE;
