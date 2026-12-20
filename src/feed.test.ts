import { describe, expect, it } from "vitest";
import { ReplyFeed } from "./feed.ts";
import type { ReplyEvent } from "./conversation.ts";

const all = async (feed: ReplyFeed) => {
  const got: ReplyEvent[] = [];
  for await (const e of feed) got.push(e);
  return got;
};

describe("a reply fed by events", () => {
  it("gives what was pushed before and after it is read, and ends when ended", async () => {
    const feed = new ReplyFeed();
    feed.push({ kind: "text", text: "Hello. " });
    const read = all(feed);
    feed.push({ kind: "step", label: "Reading" });
    feed.push({ kind: "done" });
    feed.end();
    expect(await read).toEqual([
      { kind: "text", text: "Hello. " },
      { kind: "step", label: "Reading" },
      { kind: "done" },
    ]);
  });

  it("takes nothing once ended, or once its reader has stopped", async () => {
    const feed = new ReplyFeed();
    feed.end();
    feed.push({ kind: "text", text: "late" });
    expect(await all(feed)).toEqual([]);

    const left = new ReplyFeed();
    left.push({ kind: "text", text: "one" });
    left.push({ kind: "text", text: "two" });
    for await (const _ of left) break;
    left.push({ kind: "text", text: "three" });
    expect(await all(left)).toEqual([]);
  });
});
