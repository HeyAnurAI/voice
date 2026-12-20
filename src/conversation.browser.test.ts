import { afterEach, describe, expect, it } from "vitest";
import {
  audioDevices,
  Conversation,
  type Agent,
  type ConversationOptions,
} from "./conversation.ts";

/** A WAV of `seconds` of silence: what the fake engine says every line as. */
function quiet(seconds = 0.1): ArrayBuffer {
  const samples = Math.round(16_000 * seconds);
  const wav = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) wav.setUint8(at + i, s.charCodeAt(i));
  };
  text(0, "RIFF");
  wav.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVEfmt ");
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, 16_000, true);
  wav.setUint32(28, 32_000, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  text(36, "data");
  wav.setUint32(40, samples * 2, true);
  return wav.buffer;
}

const until = async (ok: () => boolean, ms = 5000) => {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error("Timed out waiting.");
    await new Promise((r) => setTimeout(r, 20));
  }
};

let open: Conversation | null = null;
afterEach(() => {
  open?.stop();
  open = null;
});

/** A conversation whose engine hears nothing and keeps what it is asked to say. */
function talk(agent: Agent, more: Partial<ConversationOptions> = {}) {
  const said: string[] = [];
  const captions: string[] = [];
  const conv = new Conversation({
    engine: {
      hear: () => Promise.resolve(""),
      speak: (text) => {
        said.push(text);
        return Promise.resolve(quiet());
      },
    },
    agent,
    fillers: false,
    ...more,
  });
  conv.subscribe(() => captions.push(conv.get().caption));
  open = conv;
  return { conv, said, captions };
}

describe("a conversation, typed to", () => {
  it("says a streamed reply a sentence at a time, and listens again after", async () => {
    const { conv, said } = talk(async function* (line) {
      yield "Sure, ";
      yield `here is the plan for ${line}. `;
      await new Promise((r) => setTimeout(r, 30));
      yield { kind: "step", label: "Reading" };
      yield "It has two parts.";
    });
    await conv.start();
    expect(conv.get()).toMatchObject({ on: true, phase: "listening", micOn: true });
    await conv.send("launch");
    expect(conv.get().heard).toBe("launch");
    await until(() => said.length === 2 && conv.get().phase === "listening");
    expect(said).toEqual(["Sure, here is the plan for launch.", "It has two parts."]);
    expect(conv.get().caption).toBe("Sure, here is the plan for launch. It has two parts.");
  });

  it("takes a whole reply, and says a filler while it is slow", async () => {
    const { conv, said, captions } = talk(
      () =>
        new Promise<string>((r) =>
          setTimeout(() => {
            r("Done thinking.");
          }, 1600),
        ),
      { fillers: ["Hold on."] },
    );
    await conv.start();
    await until(() => said.includes("Hold on."));
    await conv.send("plan it");
    await until(() => said.includes("Done thinking.") && conv.get().phase === "listening");
    expect(captions).toContain("Hold on");
  });

  it("answers a shortcut itself, never asking the agent", async () => {
    let asked = 0;
    const { conv, said } = talk(
      () => {
        asked++;
        return "From the agent.";
      },
      { shortcut: (line) => (line === "dark mode" ? "Dark mode." : null) },
    );
    await conv.start();
    await conv.send("dark mode");
    await until(() => said.includes("Dark mode.") && conv.get().phase === "listening");
    expect(asked).toBe(0);
    await conv.send("what next");
    await until(() => said.includes("From the agent."));
    expect(asked).toBe(1);
  });

  it("stops the agent's work when the answer is cancelled, and says none of it", async () => {
    let stopped = false;
    const { conv, said } = talk(async function* (_line, { signal }) {
      await new Promise<void>((r) => {
        signal.addEventListener("abort", () => {
          stopped = true;
          r();
        });
      });
      yield "Too late to say.";
    });
    await conv.start();
    await conv.send("a long job");
    expect(conv.get().phase).toBe("working");
    conv.cancel();
    expect(conv.get().phase).toBe("listening");
    await until(() => stopped);
    await new Promise((r) => setTimeout(r, 100));
    expect(said).toEqual([]);
  });

  it("says the words said to it at once, without the agent", async () => {
    let asked = 0;
    const { conv } = talk(() => {
      asked++;
      return "";
    });
    await conv.start();
    await conv.send("goodbye");
    expect(asked).toBe(0);
    expect(conv.get().on).toBe(false);
  });
});

describe("what a conversation keeps and tells", () => {
  it("keeps every turn as a message, the agent's growing as it is said, with its latency", async () => {
    const events: string[] = [];
    const { conv } = talk(
      async function* () {
        yield "First sentence. ";
        yield { kind: "step", label: "Reading" };
        yield "Second one.";
      },
      { onEvent: (e) => events.push(e.kind) },
    );
    await conv.start();
    await conv.send("tell me");
    await until(() => conv.get().phase === "listening" && conv.get().messages.length === 2);
    const [you, agent] = conv.get().messages;
    expect(you).toMatchObject({ role: "user", text: "tell me", done: true });
    expect(agent).toMatchObject({ role: "agent", text: "First sentence. Second one.", done: true });
    expect(agent?.settled).toBe(agent?.text.length);
    expect(agent?.ms).toBeGreaterThanOrEqual(0);
    expect(agent?.interrupted).toBeUndefined();
    expect(events.slice(0, 3)).toEqual(["heard", "asked", "words"]);
    expect(events).toEqual(expect.arrayContaining(["step", "speaking"]));
  });

  it("marks the agent's message cut short when the conversation stops mid-reply", async () => {
    const { conv } = talk(async function* () {
      yield "This is a long reply. ";
      yield "It goes on. ";
      await new Promise((r) => setTimeout(r, 2000));
      yield "And on.";
    });
    await conv.start();
    await conv.send("go");
    await until(() => conv.get().phase === "speaking");
    conv.stop();
    const agent = conv.get().messages.at(-1);
    expect(agent).toMatchObject({ role: "agent", done: true, interrupted: true });
  });

  it("changes its fillers while it runs, and says none once they are off", async () => {
    const { conv, said, captions } = talk(
      () => new Promise<string>((r) => setTimeout(() => r("Late."), 1600)),
      { fillers: ["Hold on."] },
    );
    await conv.start();
    conv.setFillers(false);
    await conv.send("slow");
    await until(() => said.includes("Late.") && conv.get().phase === "listening");
    expect(captions).not.toContain("Hold on");
  });

  it("lists the microphones, and switches to one with the microphone open", async () => {
    const { conv } = talk(() => "");
    await conv.start();
    const { microphones } = await audioDevices();
    expect(microphones.length).toBeGreaterThan(0);
    await conv.setMicrophone(microphones[0]?.id);
    expect(conv.get()).toMatchObject({ on: true, micOn: true });
    await conv.setSpeaker(undefined);
  });
});
