import type { Agent } from "../../src/types.ts";

const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/**
 * An agent that answers at once, with a different short sentence each turn: no language
 * model's time is in the figure, and no sound is made twice. For comparing the library's own
 * timings with a recording (heard.ts) on the same footing.
 */
export function fixedAgent(): Agent {
  let turn = 0;
  // eslint-disable-next-line @typescript-eslint/require-await -- an async generator to be an agent that streams, with nothing of its own to wait for
  return async function* () {
    const n = turn++;
    yield `Okay, that is note ${NUMBERS[n % 10] ?? ""} of group ${NUMBERS[Math.floor(n / 10) % 10] ?? ""}, and I have it written down.`;
  };
}
