import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Conversation } from "../conversation.ts";
import type { ConversationOptions } from "../types.ts";
import type { VoiceEngine } from "./engine.ts";
import { localEngine } from "./local-engine.ts";
import { doubled, fromMulaw, halved, toMulaw } from "./phone-sound.ts";
import { StreamAudio } from "./stream-audio.ts";

/** A WebSocket as a server has it: the `ws` package's, or another with the same calls. */
export type CallSocket = {
  send: (text: string) => void;
  close: (code?: number) => void;
  on: ((event: "message", told: (data: unknown) => void) => unknown) &
    ((event: "close" | "error", told: () => void) => unknown);
};

/** A phone call being answered. */
export type PhoneCall = {
  /** Twilio's id for it (`CA…`). */
  id: string;
  /** Who is calling and the number they called, as Twilio gives them ("+12025550123"). */
  from: string;
  to: string;
  /** End it, once what is being said is over: for an agent that has said goodbye. */
  hangUp: () => void;
};

/** What a call's conversation is given: its agent, and any of `Conversation`'s other options. */
export type CallConversation = Omit<ConversationOptions, "engine" | "audio"> & {
  /** Said as the call is answered. */
  greeting?: string;
};

export type TwilioCallsOptions = {
  engine: VoiceEngine;
  /** The account's Auth Token: requests are checked to be Twilio's with it. */
  authToken: string;
  /** The address Twilio is given for incoming calls, exactly as it is there ("https://…/call"). */
  url: string;
  /** Where the call's sound goes, a WebSocket Twilio can reach ("wss://…/sound"), with no query. */
  soundUrl: string;
  /** Each call's agent and options, as it is answered. */
  conversation: (call: PhoneCall) => CallConversation;
  /** How many calls at once; the rest hear a busy line. 8 by default, what an Apple M4 answers quickly. */
  most?: number;
};

export type TwilioCalls = {
  /**
   * An incoming call: Twilio's POST to `url`, its form fields and its `X-Twilio-Signature`
   * header. Gives the XML to answer with (`text/xml`); null when it isn't Twilio's (answer 403).
   */
  answer: (fields: Record<string, string>, signature: string | undefined) => string | null;
  /** A WebSocket opened at `soundUrl`. Closed unless it brings a call that was just answered. */
  connect: (socket: CallSocket) => void;
  /** How many calls there are now. */
  readonly count: number;
  /** End every call. */
  close: () => void;
};

/** How long after it is answered a call's sound may come. */
const COMES_WITHIN_MS = 30_000;

/**
 * Phone calls through Twilio: each is a conversation of its own, all on one engine. Twilio asks
 * `url` what to do with a call, and is told to send its sound to `soundUrl`, with a key for that
 * call alone: nobody else can open a conversation there. Needs a server of yours for the two.
 */
export function twilioCalls(o: TwilioCallsOptions): TwilioCalls {
  const most = o.most ?? 8;
  /** Calls answered whose sound hasn't come yet, by their key. */
  const expected = new Map<string, { id: string; from: string; to: string; until: number }>();
  const calls = new Set<() => void>();
  const count = () => {
    for (const [key, call] of expected) if (call.until < Date.now()) expected.delete(key);
    return calls.size + expected.size;
  };

  return {
    get count() {
      return count();
    },
    answer: (fields, signature) => {
      if (!isTwilios({ authToken: o.authToken, url: o.url, fields, signature })) return null;
      if (count() >= most) return twiml('<Reject reason="busy"/>');
      const key = randomBytes(18).toString("base64url");
      expected.set(key, {
        id: fields.CallSid ?? "",
        from: fields.From ?? "",
        to: fields.To ?? "",
        until: Date.now() + COMES_WITHIN_MS,
      });
      return twiml(
        `<Connect><Stream url="${xml(o.soundUrl)}"><Parameter name="key" value="${key}"/></Stream></Connect>`,
      );
    },
    connect: (socket) => {
      let end: (() => void) | null = null;
      let receive: ((payload: string) => void) | null = null;
      const late = setTimeout(() => socket.close(1008), COMES_WITHIN_MS);
      const over = () => {
        clearTimeout(late);
        end?.();
      };
      socket.on("close", over);
      socket.on("error", over);
      socket.on("message", (data) => {
        const m = messageOf(data);
        if (m?.event === "media" && m.media?.track !== "outbound")
          receive?.(m.media?.payload ?? "");
        else if (m?.event === "stop") {
          over();
          socket.close(1000);
        } else if (m?.event === "start" && !end) {
          clearTimeout(late);
          count();
          const key = m.start?.customParameters?.key ?? "";
          const call = expected.get(key);
          const stream = m.start?.streamSid;
          // Once only: the key is spent.
          expected.delete(key);
          if (!call || !stream || m.start?.callSid !== call.id) {
            socket.close(1008);
            return;
          }
          const talk = talkOn(socket, stream, call, o);
          receive = talk.receive;
          end = () => {
            if (calls.delete(end as () => void)) talk.stop();
          };
          calls.add(end);
        }
      });
    },
    close: () => {
      expected.clear();
      for (const end of [...calls]) end();
    },
  };
}

/** The conversation of one call, from its first sound to its last. */
function talkOn(
  socket: CallSocket,
  streamSid: string,
  { id, from, to }: { id: string; from: string; to: string },
  o: TwilioCallsOptions,
) {
  const up = doubled();
  const down = halved();
  const send = (m: object) => socket.send(JSON.stringify({ ...m, streamSid }));
  const audio = new StreamAudio({
    send: (pcm) => {
      const payload = Buffer.from(toMulaw(down(pcm))).toString("base64");
      send({ event: "media", media: { payload } });
    },
    cut: () => send({ event: "clear" }),
  });
  let leaving = false;
  const { greeting, ...options } = o.conversation({
    id,
    from,
    to,
    hangUp: () => {
      leaving = true;
      settle();
    },
  });
  const conversation = new Conversation({ ...options, engine: localEngine(o.engine), audio });
  let started = false;
  let over = false;
  const stop = () => {
    if (over) return;
    over = true;
    conversation.stop();
    // Twilio hangs up: there is nothing after the stream in what it was told to do.
    socket.close(1000);
  };
  const settle = () => {
    if (!started || over) return;
    const { on, micOn, phase } = conversation.get();
    // "Goodbye" ends it. So does what switches a page's microphone off (told to, or nothing said
    // for five minutes): on a phone there is no way to switch it on again.
    if (!on || !micOn || (leaving && phase === "listening")) stop();
  };
  conversation.subscribe(settle);
  void conversation.start().then(
    () => {
      if (over) return;
      started = true;
      if (greeting) conversation.announce(greeting);
    },
    () => stop(),
  );
  return {
    receive: (payload: string) => audio.receive(up(fromMulaw(Buffer.from(payload, "base64")))),
    stop,
  };
}

/**
 * Whether a request is Twilio's: its `X-Twilio-Signature` is the address and the form's fields,
 * by name, signed with the account's Auth Token.
 */
export function isTwilios({
  authToken,
  url,
  fields,
  signature,
}: {
  authToken: string;
  url: string;
  fields: Record<string, string>;
  signature: string | undefined;
}): boolean {
  if (!authToken || !signature) return false;
  const signed = Object.keys(fields)
    .sort()
    .reduce((text, name) => text + name + (fields[name] ?? ""), url);
  const right = createHmac("sha1", authToken).update(signed, "utf8").digest();
  const given = Buffer.from(signature, "base64");
  return given.length === right.length && timingSafeEqual(given, right);
}

type FromTwilio = {
  event?: string;
  start?: { streamSid?: string; callSid?: string; customParameters?: Record<string, string> };
  media?: { track?: string; payload?: string };
};

function messageOf(data: unknown): FromTwilio | null {
  try {
    const m = JSON.parse(String(data)) as unknown;
    return m && typeof m === "object" ? m : null;
  } catch {
    return null;
  }
}

const twiml = (inside: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Response>${inside}</Response>`;
const xml = (text: string) => text.replace(/[<>&"']/g, (c) => `&#${String(c.charCodeAt(0))};`);
