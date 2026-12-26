import type { VoiceEngine } from "./engine.ts";

/** A text's sound as `engine` makes it, a WAV at a time; it is made whether or not it is taken. */
export async function* spokenPieces(
  engine: VoiceEngine,
  text: string,
  voice: string | undefined,
): AsyncGenerator<Uint8Array> {
  const made: Uint8Array[] = [];
  let over = false;
  let wake: () => void = () => undefined;
  const speaking = engine.speak(text, {
    stream: true,
    voice,
    piece: (wav) => {
      made.push(wav);
      wake();
    },
  });
  void speaking.finally(() => {
    over = true;
    wake();
  });
  for (;;) {
    const next = made.shift();
    if (next) yield next;
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- set once it is all made
    else if (over) return;
    else
      await new Promise<void>((r) => {
        wake = r;
      });
  }
}
