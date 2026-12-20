import type { ReplyEvent } from "./conversation.ts";

/**
 * A reply made from events as they happen, for an agent that calls back rather than
 * streams: `push` each, `end` when it is over. Read once, by the conversation.
 */
export class ReplyFeed implements AsyncIterable<ReplyEvent> {
  private readonly ahead: ReplyEvent[] = [];
  private waiting: ((r: IteratorResult<ReplyEvent>) => void) | null = null;
  private over = false;

  push(e: ReplyEvent): void {
    if (this.over) return;
    const take = this.waiting;
    this.waiting = null;
    if (take) take({ value: e, done: false });
    else this.ahead.push(e);
  }

  end(): void {
    this.over = true;
    const take = this.waiting;
    this.waiting = null;
    take?.({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<ReplyEvent> {
    return {
      next: () => {
        const e = this.ahead.shift();
        if (e) return Promise.resolve({ value: e, done: false });
        if (this.over) return Promise.resolve({ value: undefined, done: true });
        return new Promise((take) => (this.waiting = take));
      },
      // The conversation stopped listening (talked over): nothing more is kept.
      return: () => {
        this.over = true;
        this.ahead.length = 0;
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}
