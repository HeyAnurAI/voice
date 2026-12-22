import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceEngine } from "./engine.ts";
import type { HearingPart, SpeakingPart } from "./parts.ts";
import { fromMulaw, toMulaw } from "./phone-sound.ts";
import {
  isTwilios,
  twilioCalls,
  type CallConversation,
  type CallSocket,
  type PhoneCall,
  type TwilioCalls,
} from "./twilio.ts";
import { wavOf } from "./wavs.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (done: () => boolean, ms = 6000) => {
  for (const from = Date.now(); !done() && Date.now() - from < ms;) await wait(10);
  return done();
};
const URL_ = "https://voice.example/call";
const TOKEN = "12345";
const sign = (fields: Record<string, string>, url = URL_) =>
  createHmac("sha1", TOKEN)
    .update(
      url +
        Object.keys(fields)
          .sort()
          .map((k) => k + (fields[k] ?? ""))
          .join(""),
    )
    .digest("base64");

/** Hears each of `lines` in turn, and says anything as a tone of `sayMs`. */
async function engine(lines: string[], sayMs = 300) {
  const said: string[] = [];
  const hear: HearingPart = {
    name: "hear",
    ready: () => Promise.resolve(),
    hear: () => Promise.resolve(lines[0] ?? ""),
  };
  const speak: SpeakingPart = {
    name: "speak",
    ready: () => Promise.resolve(),
    speak: (text, { piece }) => {
      said.push(text);
      const n = (sayMs / 1000) * 24_000;
      piece(
        wavOf(
          Int16Array.from({ length: n }, (_, i) => 9000 * Math.sin(i / 8)),
          24_000,
        ),
      );
      return Promise.resolve();
    },
  };
  const e = new VoiceEngine({
    dir: path.join(mkdtempSync(path.join(tmpdir(), "voice-calls-")), "voice"),
    hear,
    speak,
  });
  await e.setOn(true);
  await e.fetchBehind();
  return { e, said };
}

/** Twilio, as its docs say it behaves, with one call on it. */
class FakeTwilio {
  readonly sent: { event: string; streamSid?: string; media?: { payload: string } }[] = [];
  closed: number | null = null;
  private readonly told = new Map<string, (data?: unknown) => void>();
  private line: ReturnType<typeof setInterval> | null = null;
  loud = false;
  readonly socket: CallSocket = {
    send: (text) => this.sent.push(JSON.parse(text) as never),
    close: (code) => {
      if (this.closed !== null) return;
      this.closed = code ?? 1005;
      if (this.line) clearInterval(this.line);
      this.told.get("close")?.();
    },
    on: (event: string, told: (data?: unknown) => void) => this.told.set(event, told),
  };
  tell(m: object) {
    this.told.get("message")?.(Buffer.from(JSON.stringify(m)));
  }
  /** Asks what to do with a call, and does it. */
  static call(calls: TwilioCalls, id = "CA1", from = "+12025550123") {
    const fields = { CallSid: id, From: from, To: "+12025550199" };
    const answer = calls.answer(fields, sign(fields));
    return { answer, key: /name="key" value="([^"]+)"/.exec(answer ?? "")?.[1] ?? "" };
  }
  stream(calls: TwilioCalls, key: string, callSid = "CA1") {
    calls.connect(this.socket);
    this.tell({ event: "connected", protocol: "Call", version: "1.0.0" });
    this.tell({
      event: "start",
      streamSid: "MZ1",
      start: { streamSid: "MZ1", callSid, customParameters: { key } },
    });
    const at = { n: 0 };
    this.line = setInterval(() => {
      const pcm = Int16Array.from({ length: 160 }, () =>
        this.loud ? 9000 * Math.sin(at.n++ / 6) : 0,
      );
      const payload = Buffer.from(toMulaw(pcm)).toString("base64");
      this.tell({ event: "media", streamSid: "MZ1", media: { track: "inbound", payload } });
    }, 20);
  }
  async say(ms: number) {
    this.loud = true;
    await wait(ms);
    this.loud = false;
  }
  heard = () => this.sent.filter((m) => m.event === "media");
}

const open: TwilioCalls[] = [];
const callsOn = (
  e: VoiceEngine,
  conversation: (call: PhoneCall) => CallConversation,
  most?: number,
) => {
  const calls = twilioCalls({
    engine: e,
    authToken: TOKEN,
    url: URL_,
    soundUrl: "wss://voice.example/sound?a&b",
    conversation,
    ...(most ? { most } : {}),
  });
  open.push(calls);
  return calls;
};
afterEach(() => {
  vi.useRealTimers();
  for (const c of open.splice(0)) c.close();
});
const echo = (): CallConversation => ({ agent: (line) => `You said ${line}.`, fillers: false });

describe("whether a request is Twilio's", () => {
  // The example in Twilio's own docs (usage/security).
  const example = {
    authToken: TOKEN,
    url: "https://mycompany.com/myapp.php?foo=1&bar=2",
    fields: {
      CallSid: "CA1234567890ABCDE",
      Caller: "+12349013030",
      Digits: "1234",
      From: "+12349013030",
      To: "+18005551212",
    },
  };
  it("is told by its signature", () => {
    const signature = "0/KCTR6DLpKmkAf8muzZqo1nDgQ=";
    expect(isTwilios({ ...example, signature })).toBe(true);
    expect(isTwilios({ ...example, signature, url: `${example.url}3` })).toBe(false);
    expect(isTwilios({ ...example, signature, fields: { ...example.fields, Digits: "1" } })).toBe(
      false,
    );
    for (const bad of [undefined, "", "AAAA"])
      expect(isTwilios({ ...example, signature: bad })).toBe(false);
    // With no token of its own to check by, nothing is Twilio's.
    expect(isTwilios({ ...example, signature, authToken: "" })).toBe(false);
  });
});

describe("a phone call", () => {
  it(
    "is greeted, heard and answered, and ends when they hang up",
    { timeout: 15_000 },
    async () => {
      const { e, said } = await engine(["what are the risks"]);
      const seen: PhoneCall[] = [];
      const calls = callsOn(e, (call) => {
        seen.push(call);
        return { ...echo(), greeting: "Hello there." };
      });
      const { answer, key } = FakeTwilio.call(calls);
      expect(answer).toContain('<Connect><Stream url="wss://voice.example/sound?a&#38;b">');
      const phone = new FakeTwilio();
      phone.stream(calls, key);
      expect(calls.count).toBe(1);
      expect(seen[0]).toMatchObject({ id: "CA1", from: "+12025550123", to: "+12025550199" });
      expect(await until(() => phone.heard().length > 5)).toBe(true);
      expect(said).toEqual(["Hello there."]);
      // 20 ms of μ-law at a time, to this stream, with sound in it.
      const one = phone.heard()[4];
      expect(one?.streamSid).toBe("MZ1");
      const bytes = Buffer.from(one?.media?.payload ?? "", "base64");
      expect(bytes).toHaveLength(160);
      expect(Math.max(...fromMulaw(bytes))).toBeGreaterThan(3000);
      await wait(500);
      await phone.say(600);
      expect(await until(() => said.length === 2)).toBe(true);
      expect(said[1]).toBe("You said what are the risks.");
      phone.tell({ event: "stop", streamSid: "MZ1" });
      expect(calls.count).toBe(0);
      expect(phone.closed).toBe(1000);
      const after = phone.sent.length;
      await wait(100);
      expect(phone.sent).toHaveLength(after);
    },
  );

  it("clears what it was saying when it is talked over", { timeout: 15_000 }, async () => {
    const { e } = await engine(["no wait go back"], 5000);
    const calls = callsOn(e, () => ({ ...echo(), greeting: "A long hello." }));
    const phone = new FakeTwilio();
    phone.stream(calls, FakeTwilio.call(calls).key);
    await until(() => phone.heard().length > 10);
    await phone.say(700);
    expect(await until(() => phone.sent.some((m) => m.event === "clear"))).toBe(true);
    expect(phone.sent.find((m) => m.event === "clear")?.streamSid).toBe("MZ1");
  });

  it.each([
    ["they say goodbye", ["goodbye"], undefined],
    ["the agent hangs up, once it has said its last words", ["book it for five"], "Bye now."],
  ])("ends when %s", { timeout: 15_000 }, async (_, lines, last) => {
    const { e, said } = await engine([...lines]);
    const calls = callsOn(e, (call) => ({
      fillers: false,
      agent: () => {
        call.hangUp();
        return last ?? "";
      },
    }));
    const phone = new FakeTwilio();
    phone.stream(calls, FakeTwilio.call(calls).key);
    await wait(200);
    await phone.say(600);
    expect(await until(() => phone.closed !== null)).toBe(true);
    expect(phone.closed).toBe(1000);
    expect(said).toEqual(last ? [last] : []);
    // All of it was sent: 300 ms is 15 pieces.
    if (last) expect(phone.heard().length).toBeGreaterThanOrEqual(15);
    expect(calls.count).toBe(0);
  });
});

describe("who may call", () => {
  it("is only Twilio, once for each call answered", async () => {
    const { e } = await engine([]);
    const made = vi.fn(echo);
    const calls = callsOn(e, made);
    const fields = { CallSid: "CA1", From: "+1", To: "+2" };
    expect(calls.answer(fields, "AAAA")).toBeNull();
    expect(calls.answer(fields, undefined)).toBeNull();
    // No key, a wrong one, another call's, and one already used.
    const { key } = FakeTwilio.call(calls);
    for (const [k, id] of [
      ["", "CA1"],
      ["guess", "CA1"],
    ] as const) {
      const phone = new FakeTwilio();
      phone.stream(calls, k, id);
      expect(phone.closed).toBe(1008);
    }
    const other = new FakeTwilio();
    other.stream(calls, FakeTwilio.call(calls, "CA2").key, "CA1");
    expect(other.closed).toBe(1008);
    expect(made).not.toHaveBeenCalled();
    const phone = new FakeTwilio();
    phone.stream(calls, key);
    expect(phone.closed).toBeNull();
    const again = new FakeTwilio();
    again.stream(calls, key);
    expect(again.closed).toBe(1008);
    expect(made).toHaveBeenCalledTimes(1);
  });

  it("hears a busy line past the most, and calls that never came don't count for long", async () => {
    const { e } = await engine([]);
    const calls = callsOn(e, echo, 2);
    vi.useFakeTimers();
    expect(FakeTwilio.call(calls, "CA1").key).not.toBe("");
    expect(FakeTwilio.call(calls, "CA2").key).not.toBe("");
    expect(FakeTwilio.call(calls, "CA3").answer).toContain('<Reject reason="busy"/>');
    vi.advanceTimersByTime(31_000);
    expect(calls.count).toBe(0);
    expect(FakeTwilio.call(calls, "CA3").key).not.toBe("");
  });

  it("isn't kept waiting on one that says nothing, or nonsense", async () => {
    const { e } = await engine([]);
    const calls = callsOn(e, echo);
    vi.useFakeTimers();
    const phone = new FakeTwilio();
    calls.connect(phone.socket);
    phone.tell([]);
    phone.tell({ event: "media", media: { payload: "AAAA" } });
    vi.advanceTimersByTime(31_000);
    expect(phone.closed).toBe(1008);
  });
});
