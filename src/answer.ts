import type { Answer, ReplyEvent } from "./conversation.ts";

/** Any answer the agent gives, as events: a whole reply is one `done`, a string in a stream is text. */
export async function replyOf(ask: () => Answer): Promise<AsyncIterable<ReplyEvent>> {
  const answer = await ask();
  if (typeof answer === "string") return whole(answer);
  const stream = answer;
  return {
    async *[Symbol.asyncIterator]() {
      for await (const e of stream) yield typeof e === "string" ? { kind: "text", text: e } : e;
    },
  };
}

/** A whole reply, said once it is known. */
function whole(text: string): AsyncIterable<ReplyEvent> {
  return {
    [Symbol.asyncIterator]: () => {
      let given = false;
      return {
        next: () =>
          Promise.resolve(
            given
              ? { value: undefined, done: true as const }
              : ((given = true), { value: { kind: "done" as const, text }, done: false as const }),
          ),
      };
    },
  };
}
