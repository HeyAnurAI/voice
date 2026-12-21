/**
 * The sound every part of voice passes around, page and Node alike: one channel at 16 kHz,
 * which every model hears, given to the voice detector 32 ms at a time.
 */

/** Samples a second: what the page sends the engine, and what each model hears. */
export const RATE = 16_000;
/** How much the voice detector hears at a time: 32 ms. */
export const FRAME = 512;
/** How sure the voice detector must be that a frame is a voice. */
export const VOICED = 0.5;
