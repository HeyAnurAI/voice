import { describe, expect, it } from "vitest";
import { FINISHED_MS, MID_MS, NUMBER_MS, PAUSE_MS, TICK_MS } from "./turn-end.ts";
import { TurnTaking, type Listened } from "./turn-taking.ts";

const LOUD = 0.1;
const QUIET = 0.002;

/** The rules on a clock of their own: `run` looks at one level for a while, and keeps what they said. */
function clock({ asks = false, pauseMs }: { asks?: boolean; pauseMs?: number } = {}) {
  const turns = new TurnTaking();
  let now = 1000;
  turns.recording(now);
  return {
    turns,
    now: () => now,
    run(level: number, ms: number): (Listened & { at: number })[] {
      const said: (Listened & { at: number })[] = [];
      for (const until = now + ms; now < until;) {
        now += TICK_MS;
        const next = turns.listen({ level, now, asks, pauseMs });
        if (Object.keys(next).length) said.push({ ...next, at: now });
        if (next.then === "end") break;
      }
      return said;
    },
  };
}
/** The first look after a wait: the rules look every `TICK_MS`. */
const lookAfter = (ms: number) => (Math.floor(ms / TICK_MS) + 1) * TICK_MS;
const thens = (said: Listened[]) => said.flatMap((s) => (s.then ? [s.then] : []));

describe("the person's turn", () => {
  it("begins with sound that lasts, not with a click", () => {
    const c = clock();
    c.run(LOUD, 80);
    c.run(QUIET, 400);
    expect(c.turns.spoke).toBe(false);
    c.run(LOUD, 120);
    expect(c.turns.spoke).toBe(true);
  });

  it("ends a pause after the sound drops, heard ahead by then", () => {
    const c = clock();
    c.run(LOUD, 1000);
    const dropped = c.now();
    const said = c.run(QUIET, 3000);
    expect(said.filter((s) => s.hear)).toHaveLength(1);
    expect(said.at(-1)?.then).toBe("end");
    expect(said.at(-1)?.at).toBe(dropped + PAUSE_MS + TICK_MS);
  });

  it("ends after the app's own pause", () => {
    const c = clock({ pauseMs: 400 });
    c.run(LOUD, 1000);
    const dropped = c.now();
    expect(c.run(QUIET, 3000).at(-1)?.at).toBe(dropped + 400 + TICK_MS);
  });

  it("ends soon after it sounds finished and its words are heard, not before", () => {
    const c = clock({ asks: true });
    c.run(LOUD, 1000);
    const dropped = c.now();
    const [asked] = c.run(QUIET, 120);
    expect(asked?.ask?.ms).toBeGreaterThan(1000);
    expect(asked?.hear).toBeDefined();
    if (!asked?.ask || !asked.hear) return;
    asked.ask.verdict.sure = 0.95;
    expect(thens(c.run(QUIET, 80))).toEqual([]);
    asked.hear.text = "What are the risks here?";
    c.turns.heard(asked.hear.text, c.now());
    // Not at once: somebody who goes on within a third of a second is still heard.
    const said = c.run(QUIET, 1000);
    expect(thens(said)).toEqual(["end"]);
    expect(said.at(-1)?.at).toBe(dropped + lookAfter(FINISHED_MS));
  });

  it("hears somebody who goes on just after a line that sounds finished as one turn", () => {
    const c = clock({ asks: true });
    c.run(LOUD, 1000);
    const [asked] = c.run(QUIET, 120);
    if (!asked?.ask || !asked.hear) throw new Error("Nothing was asked");
    asked.ask.verdict.sure = 0.95;
    asked.hear.text = "I need to change my booking.";
    c.turns.heard(asked.hear.text, c.now());
    expect(thens(c.run(QUIET, FINISHED_MS - 160))).toEqual([]);
    expect(thens(c.run(LOUD, 400))).not.toContain("end");
  });

  /** How long after the sound drops a turn heard as `text` ends, where it surely sounds unfinished. */
  const endsAfter = (text: string) => {
    const c = clock({ asks: true });
    c.run(LOUD, 400);
    const dropped = c.now();
    const [asked] = c.run(QUIET, 120);
    if (!asked?.ask || !asked.hear) throw new Error("Nothing was asked");
    asked.ask.verdict.sure = 0.02;
    asked.hear.text = text;
    c.turns.heard(text, c.now());
    return (c.run(QUIET, 5000).at(-1)?.at ?? 0) - dropped;
  };

  it("waits longer after a number read out, however finished it sounds", () => {
    const ends = (text: string, sure: number) => {
      const c = clock({ asks: true });
      c.run(LOUD, 400);
      const dropped = c.now();
      const [asked] = c.run(QUIET, 120);
      if (!asked?.ask || !asked.hear) throw new Error("Nothing was asked");
      asked.ask.verdict.sure = sure;
      asked.hear.text = text;
      c.turns.heard(text, c.now());
      return (c.run(QUIET, 5000).at(-1)?.at ?? 0) - dropped;
    };
    expect(ends("Four four seven one.", 0.95)).toBe(PAUSE_MS + NUMBER_MS + TICK_MS);
    expect(ends("Four four seven one.", 0.02)).toBe(PAUSE_MS + NUMBER_MS + TICK_MS);
    expect(ends("Have a good one.", 0.95)).toBe(lookAfter(FINISHED_MS));
  });

  it("ends a short, whole answer at the usual pause, though it surely sounds unfinished", () => {
    expect(endsAfter("No.")).toBe(PAUSE_MS + TICK_MS);
    expect(endsAfter("Can you summarize.")).toBe(PAUSE_MS + MID_MS + TICK_MS);
  });

  it("hears a short answer that goes on within the pause as one turn", () => {
    const c = clock({ asks: true });
    c.run(LOUD, 400);
    const [asked] = c.run(QUIET, 120);
    if (!asked?.ask || !asked.hear) throw new Error("Nothing was asked");
    asked.ask.verdict.sure = 0.02;
    asked.hear.text = "No.";
    c.turns.heard("No.", c.now());
    expect(thens(c.run(QUIET, PAUSE_MS - 200))).toEqual([]);
    expect(thens(c.run(LOUD, 400))).not.toContain("end");
  });

  it("drops what it asked when the person goes on, and asks again at the next pause", () => {
    const c = clock({ asks: true });
    c.run(LOUD, 1000);
    const first = c.run(QUIET, 120)[0]?.hear;
    c.run(LOUD, 400);
    const second = c.run(QUIET, 120)[0]?.hear;
    expect(first && second).toBeDefined();
    if (!first || !second) return;
    expect(c.turns.isLatest(first)).toBe(false);
    expect(c.turns.isLatest(second)).toBe(true);
  });

  it("ends where the sound never drops, once the words stop changing", () => {
    const c = clock();
    c.run(LOUD, 400);
    c.turns.caption("what are the risks", c.now());
    const from = c.now();
    const end = c.run(LOUD, 10_000).at(-1);
    expect(end?.then).toBe("end");
    expect((end?.at ?? 0) - from).toBeLessThan(3300);
  });

  it("ends after half a minute, whatever is heard", () => {
    const c = clock();
    const end = c.run(LOUD, 40_000).at(-1);
    expect(end?.then).toBe("end");
    expect(end?.at).toBeGreaterThan(30_000);
  });

  it("asks for one caption at a time, and shows the words two hearings agree on", () => {
    const c = clock();
    expect(thens(c.run(LOUD, 3000))).toEqual(["caption"]);
    c.turns.captioned();
    expect(thens(c.run(LOUD, 600))).toEqual(["caption"]);
    expect(c.turns.caption("Tell me", c.now())).toBe(0);
    expect(c.turns.caption("tell me more", c.now())).toBe("tell me".length);
  });

  it("starts a long quiet recording over", () => {
    const c = clock();
    expect(thens(c.run(0.001, 12_000))).not.toContain("restart");
    expect(thens(c.run(0.001, 100))).toContain("restart");
  });
});

describe("talking over a reply", () => {
  const none = { backchannels: [] };

  it("turns the reply down at sound, checks it, and waits for the answer", () => {
    const { turns } = clock();
    expect(turns.overReply({ level: QUIET, now: 5000 })).toEqual({ down: false, check: false });
    expect(turns.overReply({ level: LOUD, now: 5040 })).toEqual({ down: true, check: true });
    expect(turns.overReply({ level: LOUD, now: 5080 })).toBeNull();
    turns.overChecked();
    // Not again within half a second, and back up once the sound has been gone a while.
    expect(turns.overReply({ level: LOUD, now: 5120 })).toEqual({ down: true, check: false });
    expect(turns.overReply({ level: QUIET, now: 5900 })).toEqual({ down: false, check: false });
  });

  it("stops for words of their own, not for the reply's or for listening", () => {
    const { turns } = clock();
    const echo = "The launch has two risks.";
    expect(turns.talkedOver("the launch has two risks", echo, none, 5000)).toBe(false);
    expect(turns.talkedOver("mm-hm", echo, none, 5000)).toBe(false);
    expect(turns.talkingOver(5000)).toBe(false);
    expect(turns.talkedOver("wait, go back", echo, none, 5000)).toBe(true);
    expect(turns.talkingOver(6000)).toBe(true);
    expect(turns.talkingOver(6600)).toBe(false);
  });

  it("starts their turn from where their sound began, within what was heard", () => {
    const { turns } = clock();
    turns.overReply({ level: LOUD, now: 5000 });
    expect(turns.wordsFrom(6000)).toBe(4700);
    expect(turns.wordsFrom(20_000)).toBe(16_000);
  });
});

describe("while it works", () => {
  it("hears what was said once it is over, one at a time", () => {
    const { turns } = clock();
    expect(turns.whileWorking({ level: LOUD, now: 5000 })).toBe(false);
    expect(turns.whileWorking({ level: QUIET, now: 5400 })).toBe(false);
    expect(turns.whileWorking({ level: QUIET, now: 5500 })).toBe(true);
    turns.whileWorking({ level: LOUD, now: 5600 });
    expect(turns.whileWorking({ level: QUIET, now: 6200 })).toBe(false);
    turns.workChecked();
    turns.whileWorking({ level: LOUD, now: 6300 });
    expect(turns.whileWorking({ level: QUIET, now: 6800 })).toBe(true);
  });
});
