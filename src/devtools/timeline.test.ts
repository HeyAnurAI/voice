import { describe, expect, it } from "vitest";
import type { ConversationEvent, Message } from "../types.ts";
import { isRecording, summaryOf, Timeline, type DevtoolsTurn } from "./timeline.ts";

const msg = (id: number, role: Message["role"], text: string, more: Partial<Message> = {}) =>
  ({ id, role, text, settled: text.length, done: true, at: 0, ...more }) satisfies Message;

const turnEvent = (ms: number, at: number): ConversationEvent => ({
  kind: "turn",
  at,
  ms,
  asked: true,
  pauseMs: 400,
  hearMs: 100,
  toAgentMs: 0,
  agentMs: ms - 580,
  firstWordsMs: 300,
  voiceMs: 80,
});

describe("a conversation, turn by turn", () => {
  it("makes a turn of what was heard, the agent's steps, its reply and its times", () => {
    const t = new Timeline();
    t.add({ kind: "started", at: 0 });
    t.setMessages([msg(0, "user", "Move the call to five.")]);
    t.add({ kind: "heard", text: "Move the call to five.", at: 1000 });
    t.add({ kind: "asked", at: 1010 });
    t.add({ kind: "step", text: "Moving an event", at: 1360 });
    t.add({ kind: "words", ms: 290, at: 1300 });
    t.setMessages([
      msg(0, "user", "Move the call to five."),
      msg(1, "agent", "Done. I moved it.", { settled: 0, done: false }),
    ]);
    expect(t.turns[0]).toMatchObject({ reply: "Done. I moved it.", said: 0, done: false });
    t.add({ kind: "speaking", text: "Done.", at: 2000 });
    t.add(turnEvent(1960, 2000));
    t.setMessages([msg(0, "user", "Move the call to five."), msg(1, "agent", "Done. I moved it.")]);
    t.add({ kind: "idle", at: 3000 });

    expect(t.turns).toEqual([
      {
        n: 1,
        at: 1000,
        heard: "Move the call to five.",
        asked: true,
        steps: [{ text: "Moving an event", ms: 350 }],
        reply: "Done. I moved it.",
        said: 17,
        interrupted: false,
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- vitest types its matchers as any
        numbers: expect.objectContaining({ ms: 1960, pauseMs: 400 }),
        done: true,
      },
    ] satisfies DevtoolsTurn[]);
  });

  it("marks a reply talked over, and keeps how much of it was said", () => {
    const t = new Timeline();
    t.setMessages([msg(0, "user", "And tomorrow?")]);
    t.add({ kind: "heard", text: "And tomorrow?", at: 0 });
    t.add({ kind: "asked", at: 0 });
    t.setMessages([
      msg(0, "user", "And tomorrow?"),
      msg(1, "agent", "Standup at nine, then you're free.", { settled: 16 }),
    ]);
    t.add(turnEvent(970, 500));
    t.add({ kind: "interrupted", at: 900 });
    t.setMessages([
      msg(0, "user", "And tomorrow?"),
      msg(1, "agent", "Standup at nine, then you're free.", { settled: 16, interrupted: true }),
      msg(2, "user", "Never mind."),
    ]);
    t.add({ kind: "heard", text: "Never mind.", command: "quiet", at: 1000 });

    expect(t.turns[0]).toMatchObject({ interrupted: true, said: 16, done: true });
    expect(t.turns[1]).toMatchObject({ command: "quiet", asked: false, reply: "", done: true });
    expect(t.summary).toMatchObject({ turns: 2, interrupted: 1, medianMs: 970 });
  });

  it("takes the reply from what was said when it isn't given the messages", () => {
    const t = new Timeline();
    t.add({ kind: "heard", text: "Hello.", at: 0 });
    t.add({ kind: "asked", at: 0 });
    t.add({ kind: "speaking", text: "Hi there.", at: 10 });
    t.add({ kind: "speaking", text: "How can I help?", at: 20 });
    expect(t.turns[0]?.reply).toBe("Hi there. How can I help?");
  });

  it("starts a new record when a new conversation starts, or when cleared", () => {
    const t = new Timeline();
    let told = 0;
    t.subscribe(() => told++);
    t.add({ kind: "heard", text: "One.", at: 0 });
    t.add({ kind: "started", at: 10 });
    expect(t.turns).toEqual([]);
    expect(t.log).toHaveLength(1);
    t.add({ kind: "heard", text: "Two.", at: 20 });
    t.clear();
    expect(t.turns).toEqual([]);
    expect(told).toBe(4);
  });

  it("keeps the newest events past its limit, and every turn", () => {
    const t = new Timeline(3);
    for (let i = 0; i < 5; i++) t.add({ kind: "heard", text: String(i), at: i });
    expect(t.log.map((e) => e.at)).toEqual([2, 3, 4]);
    expect(t.turns).toHaveLength(5);
  });

  it("gives the median and the 95th percentile of the turns' times", () => {
    const turn = (ms?: number): DevtoolsTurn => ({
      n: 1,
      at: 0,
      heard: "",
      asked: true,
      steps: [{ text: "a", ms: 0 }],
      reply: "",
      said: 0,
      interrupted: false,
      done: true,
      ...(ms === undefined ? {} : { numbers: { ms, asked: true } }),
    });
    expect(summaryOf([])).toEqual({
      turns: 0,
      medianMs: null,
      p95Ms: null,
      interrupted: 0,
      steps: 0,
    });
    const times = Array.from({ length: 20 }, (_, i) => (i + 1) * 100);
    expect(summaryOf([...times.map(turn), turn()])).toMatchObject({
      turns: 21,
      medianMs: 1050,
      p95Ms: 1900,
      steps: 21,
    });
  });

  it("exports JSON that it can tell from anything else", () => {
    const t = new Timeline();
    t.add({ kind: "heard", text: "Hello.", at: 0 });
    const file = JSON.parse(JSON.stringify(t.toJSON())) as unknown;
    expect(isRecording(file)).toBe(true);
    expect(file).toMatchObject({ version: 1, turns: [{ heard: "Hello." }], events: [{}] });
    expect(isRecording({ turns: [], events: [] })).toBe(false);
    expect(isRecording(null)).toBe(false);
  });
});

describe("a panel that came late", () => {
  it("makes turns of the messages so far, with their times and no waterfall", () => {
    const t = new Timeline();
    t.seed([
      msg(0, "user", "Hello."),
      msg(1, "agent", "Hi there, how can", { settled: 9, interrupted: true, ms: 900 }),
      msg(2, "user", "Never mind."),
    ]);
    expect(t.turns).toEqual([
      expect.objectContaining({ heard: "Hello.", late: true, reply: "Hi there, how can", said: 9 }),
      expect.objectContaining({ heard: "Never mind.", late: true, asked: false, reply: "" }),
    ]);
    expect(t.turns[0]).toMatchObject({ interrupted: true, numbers: { ms: 900 } });
    expect(t.summary.medianMs).toBe(900);
  });

  it("says how long after its first sound a reply was talked over", () => {
    const t = new Timeline();
    t.add({ kind: "heard", text: "Tell me.", at: 0 });
    t.add({ kind: "asked", at: 0 });
    t.add({ kind: "speaking", text: "Well,", at: 500 });
    t.add({ kind: "speaking", text: "it goes", at: 900 });
    t.add({ kind: "interrupted", at: 1700 });
    expect(t.turns[0]).toMatchObject({ interrupted: true, talkedOver: { afterMs: 1200 } });
  });
});

describe("what isn't one turn's", () => {
  it("closes a turn whose reply made no sound once the answer is over", () => {
    const t = new Timeline();
    t.setMessages([msg(1, "user", "Hello.")]);
    t.add({ kind: "heard", text: "Hello.", at: 0 });
    t.add({ kind: "asked", at: 0 });
    t.setMessages([msg(1, "user", "Hello."), msg(2, "agent", "Hi.", { settled: 0 })]);
    t.add({ kind: "idle", at: 50 });
    expect(t.turns[0]).toMatchObject({ done: true, reply: "Hi." });
    expect(t.turns[0]?.numbers).toBeUndefined();
  });

  it("never gives an announcement to the turn before it: not its reply, time, or cut", () => {
    const t = new Timeline();
    t.setMessages([msg(1, "user", "Never mind.")]);
    t.add({ kind: "heard", text: "Never mind.", command: "quiet", at: 0 });
    // A minute later, "The build finished." is said, and talked over.
    t.setMessages([msg(1, "user", "Never mind."), msg(2, "agent", "The build finished.")]);
    t.add({ kind: "speaking", text: "The build finished.", at: 60_000 });
    t.add(turnEvent(60_320, 60_000));
    t.add({ kind: "interrupted", at: 60_500 });
    expect(t.turns[0]).toMatchObject({ reply: "", interrupted: false });
    expect(t.turns[0]?.numbers).toBeUndefined();
    expect(t.summary).toMatchObject({ medianMs: null, interrupted: 0 });
  });

  it("starts over when cleared mid-turn, and when a new conversation starts", () => {
    const t = new Timeline();
    t.setMessages([msg(1, "user", "One.")]);
    t.add({ kind: "heard", text: "One.", at: 0 });
    t.add({ kind: "asked", at: 0 });
    t.clear();
    t.add(turnEvent(900, 10));
    t.add({ kind: "idle", at: 20 });
    expect(t.turns).toEqual([]);
    t.add({ kind: "stopped", at: 30 });
    t.add({ kind: "started", at: 40 });
    t.setMessages([msg(1, "user", "One."), msg(2, "agent", "Yes."), msg(3, "user", "Two.")]);
    t.add({ kind: "heard", text: "Two.", at: 50 });
    t.setMessages([
      msg(1, "user", "One."),
      msg(2, "agent", "Yes."),
      msg(3, "user", "Two."),
      msg(4, "agent", "Sure."),
    ]);
    expect(t.turns).toEqual([expect.objectContaining({ n: 1, heard: "Two.", reply: "Sure." })]);
  });

  it("opens only files whose every turn and event is whole", () => {
    const t = new Timeline();
    t.add({ kind: "heard", text: "Hello.", at: 0 });
    const good = JSON.parse(JSON.stringify(t.toJSON())) as { turns: Record<string, unknown>[] };
    expect(isRecording(good)).toBe(true);
    const broken = (turn: Record<string, unknown>) => ({ ...good, turns: [turn] });
    expect(isRecording(broken({ n: 1, heard: "x" }))).toBe(false);
    expect(isRecording(broken({ ...good.turns[0], n: '1"]' }))).toBe(false);
    expect(isRecording(broken({ ...good.turns[0], steps: [{ text: 1 }] }))).toBe(false);
    expect(isRecording({ ...good, events: [{ kind: "heard" }] })).toBe(false);
  });
});
