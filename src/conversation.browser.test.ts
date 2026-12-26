import { afterEach, describe, expect, it } from "vitest";
import { audioDevices, Conversation } from "./conversation.ts";
import { PageAudio } from "./page-audio.ts";
import type { Agent, ConversationEvent, ConversationOptions } from "./types.ts";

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
    expect(events.filter((k) => k !== "started").slice(0, 3)).toEqual(["heard", "asked", "words"]);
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

describe("starting and stopping, however they overlap", () => {
  /** getUserMedia, counted, and held until let go, so a test can act while it is asked for. */
  function holdMicrophone() {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const got: MediaStream[] = [];
    let calls = 0;
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    navigator.mediaDevices.getUserMedia = async (c) => {
      calls++;
      await held;
      const s = await real(c);
      got.push(s);
      return s;
    };
    return {
      calls: () => calls,
      got,
      release,
      restore: () => {
        navigator.mediaDevices.getUserMedia = real;
      },
    };
  }

  it("starts once when started twice at once: one microphone, one set of audio", async () => {
    const mic = holdMicrophone();
    const Real = window.AudioContext;
    let contexts = 0;
    window.AudioContext = class extends Real {
      constructor(o?: AudioContextOptions) {
        super(o);
        contexts++;
      }
    };
    try {
      const { conv } = talk(() => "");
      const a = conv.start();
      const b = conv.start();
      mic.release();
      await Promise.all([a, b]);
      expect(mic.calls()).toBe(1);
      // One start: its playing and its listening contexts, and no second pair left running.
      expect(contexts).toBe(2);
      expect(conv.get()).toMatchObject({ on: true, micOn: true });
    } finally {
      mic.restore();
      window.AudioContext = Real;
    }
  });

  it("leaves nothing on when stopped while the microphone is asked for", async () => {
    const mic = holdMicrophone();
    try {
      const { conv } = talk(() => "");
      const starting = conv.start();
      conv.stop();
      mic.release();
      await starting;
      expect(conv.get()).toMatchObject({ on: false, micOn: false });
      expect(mic.got.flatMap((s) => s.getTracks()).every((t) => t.readyState === "ended")).toBe(
        true,
      );
    } finally {
      mic.restore();
    }
  });

  it("can start again after the microphone was refused", async () => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("No.", "NotAllowedError"));
    const { conv } = talk(() => "");
    await expect(conv.start()).rejects.toThrow("No.");
    expect(conv.get().on).toBe(false);
    navigator.mediaDevices.getUserMedia = real;
    await conv.start();
    expect(conv.get().on).toBe(true);
  });
});

describe("what the agent is given, and what it can't do", () => {
  it("gives the agent the conversation so far, this line last, under one id", async () => {
    const seen: { lines: string[]; id: string }[] = [];
    const { conv } = talk((_line, turn) => {
      seen.push({
        lines: turn.messages.map((m) => `${m.role}: ${m.text}`),
        id: turn.conversationId,
      });
      return "Noted.";
    });
    await conv.start();
    await conv.send("first");
    await until(() => conv.get().phase === "listening" && conv.get().messages.length === 2);
    await conv.send("second");
    await until(() => conv.get().phase === "listening" && conv.get().messages.length === 4);
    expect(seen[1]?.lines).toEqual(["user: first", "agent: Noted.", "user: second"]);
    expect(seen[0]?.id).toBe(seen[1]?.id);
    expect(seen[0]?.id).toBe(conv.id);
  });

  it("says why when the agent can't answer, and keeps it as an error", async () => {
    const errors: string[] = [];
    const { conv, said } = talk(
      async function* () {
        yield { kind: "error", message: "not signed in" };
      },
      {
        onEvent: (e) => {
          if (e.kind === "error") errors.push(e.message);
        },
      },
    );
    await conv.start();
    await conv.send("hello");
    await until(() => conv.get().phase === "listening" && conv.get().messages.length === 2);
    expect(errors).toEqual(["not signed in"]);
    expect(said).toContain("The agent couldn't answer: not signed in");
    expect(conv.get().messages.at(-1)).toMatchObject({ role: "agent", error: true });
  });

  it('asks the agent even "goodbye" when commands are off', async () => {
    let asked = "";
    const { conv } = talk(
      (line) => {
        asked = line;
        return "See you.";
      },
      { commands: false },
    );
    await conv.start();
    await conv.send("goodbye");
    await until(() => asked !== "");
    expect(asked).toBe("goodbye");
    expect(conv.get().on).toBe(true);
  });
});

describe("talking over a reply", () => {
  // A stream an app made (here, sound played into it) is silent, recording nothing, between lines.
  // Real-time audio: on a busy shared CI machine its sound can stall, so it is tried again.
  it(
    "hears the words after a cut-in on a stream the app made",
    { retry: 2, timeout: 30_000 },
    async () => {
      const src = new AudioContext({ sampleRate: 48_000 });
      const dest = src.createMediaStreamDestination();
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = () => Promise.resolve(dest.stream);
      const say = (seconds: number) => {
        const n = Math.round(src.sampleRate * seconds);
        const buf = src.createBuffer(1, n, src.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / src.sampleRate);
        const node = src.createBufferSource();
        node.buffer = buf;
        node.connect(dest);
        node.start();
      };
      const lines: string[] = [];
      const events: ConversationEvent[] = [];
      const conv = new Conversation({
        engine: {
          hear: (pcm) => {
            // Words as long as the voice in the sound: the whole line only when all of it is there.
            let loud = 0;
            for (const x of pcm) if (Math.abs(x) > 1000) loud++;
            const s = loud / 16_000;
            const text =
              s > 2 ? "hold on give me the short version" : s > 0.1 ? "hold on there" : "";
            return Promise.resolve(text);
          },
          speak: () => Promise.resolve(quiet(3)),
        },
        agent: (line) => {
          lines.push(line);
          return "First part of a long answer. Second part of it. Third part, and more.";
        },
        fillers: false,
        onEvent: (e) => events.push(e),
      });
      open = conv;
      try {
        await conv.start();
        await conv.send("tell me");
        await until(() => conv.get().phase === "speaking");
        await new Promise((r) => setTimeout(r, 1500));
        say(2.5);
        await until(
          () =>
            lines.length === 2 ||
            events.some((e) => e.kind === "speaking" && e.text.startsWith("Third")),
          15_000,
        );
        expect(events.some((e) => e.kind === "interrupted")).toBe(true);
        expect(lines).toEqual(["tell me", "hold on give me the short version"]);
      } finally {
        navigator.mediaDevices.getUserMedia = real;
      }
    },
  );
});

describe("ending a turn by its sound", () => {
  /**
   * How long after a line of tone the agent is asked, where the engine is `sure` the turn is over
   * and hears it as `heard`; its captions as `caption`, the words so far.
   */
  async function closesAfter(
    sure: number | null,
    heard = "what are the risks here",
    caption = heard,
    /** The turn's first hearing, where it differs: heard as nothing at once, say. */
    firstHeard = heard,
  ): Promise<{ ms: number; asked: number[]; line: string }> {
    const src = new AudioContext({ sampleRate: 48_000 });
    const dest = src.createMediaStreamDestination();
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = () => Promise.resolve(dest.stream);
    const asked: number[] = [];
    let line = 0;
    let given = "";
    let turns = 0;
    const conv = new Conversation({
      engine: {
        hear: (pcm, { turn }) => {
          if (!pcm.some((x) => Math.abs(x) > 1000)) return Promise.resolve("");
          if (!turn) return Promise.resolve(caption);
          return Promise.resolve(turns++ === 0 ? firstHeard : heard);
        },
        speak: () => Promise.resolve(quiet()),
        ...(sure === null
          ? {}
          : {
              finished: ({ ms }: { ms: number }) => {
                asked.push(ms);
                return Promise.resolve(sure);
              },
            }),
      },
      agent: (text) => {
        line = performance.now();
        given = text;
        return "Two.";
      },
      fillers: false,
    });
    open = conv;
    try {
      await conv.start();
      await new Promise((r) => setTimeout(r, 300));
      const n = src.sampleRate;
      const buf = src.createBuffer(1, n, src.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / src.sampleRate);
      const node = src.createBufferSource();
      node.buffer = buf;
      node.connect(dest);
      const ended = new Promise<number>((r) => (node.onended = () => r(performance.now())));
      node.start();
      const end = await ended;
      await until(() => line > 0, 8000);
      return { ms: line - end, asked, line: given };
    } finally {
      navigator.mediaDevices.getUserMedia = real;
      void src.close();
    }
  }

  it("ends it at once where it sounds finished, sooner than the pause would", async () => {
    const { ms, asked } = await closesAfter(0.95);
    expect(ms).toBeLessThan(500);
    // Given the turn, and some of the microphone before it.
    expect(asked[0]).toBeGreaterThan(1000);
  }, 20_000);

  it("doesn't end it on a hearing of nothing, and hears the turn again", async () => {
    // Heard at once, as the sound drops, a short line can come back as nothing.
    const { ms, line } = await closesAfter(0.95, "what are the risks here", undefined, "");
    expect(line).toBe("what are the risks here");
    // Not at once: the pause decided, as where the sound can't tell.
    expect(ms).toBeGreaterThan(700);
  }, 20_000);

  it("waits on a line heard ending mid-thought, however finished it sounds", async () => {
    // Its captions lag: the last words are only in the turn's own hearing.
    const { ms } = await closesAfter(0.95, "tell me more about the", "tell me more");
    expect(ms).toBeGreaterThan(2000);
  }, 20_000);

  it("waits as for a line mid-thought where it surely sounds unfinished", async () => {
    const { ms } = await closesAfter(0.03);
    expect(ms).toBeGreaterThan(2000);
  }, 20_000);

  it("waits the pause where the engine can't tell, or isn't sure either way", async () => {
    for (const sure of [null, 0.3]) {
      const { ms } = await closesAfter(sure);
      expect(ms).toBeGreaterThan(700);
      expect(ms).toBeLessThan(2000);
    }
  }, 30_000);
});

describe("a turn let go of", () => {
  // The captions heard words, the turn's own hearing none: it isn't asked, and says why.
  it(
    "says a turn was dropped, with what the captions and the hearing heard",
    { timeout: 30_000 },
    async () => {
      const src = new AudioContext({ sampleRate: 48_000 });
      const dest = src.createMediaStreamDestination();
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = () => Promise.resolve(dest.stream);
      const events: ConversationEvent[] = [];
      let asked = 0;
      const conv = new Conversation({
        engine: {
          hear: (_pcm, { turn }) => Promise.resolve(turn ? "" : "tell me about it"),
          speak: () => Promise.resolve(quiet(0.2)),
        },
        agent: () => {
          asked++;
          return "Sure.";
        },
        fillers: false,
        onEvent: (e) => events.push(e),
      });
      open = conv;
      try {
        await conv.start();
        const n = Math.round(src.sampleRate * 1.5);
        const buf = src.createBuffer(1, n, src.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / src.sampleRate);
        const node = src.createBufferSource();
        node.buffer = buf;
        node.connect(dest);
        node.start();
        await until(() => events.some((e) => e.kind === "dropped"), 15_000);
        expect(events.find((e) => e.kind === "dropped")).toMatchObject({
          caption: "tell me about it",
          heard: "",
          why: "no words",
        });
        expect(asked).toBe(0);
      } finally {
        navigator.mediaDevices.getUserMedia = real;
      }
    },
  );
});

describe("a sound still being made, in a page", () => {
  const pieces = async function* (count: number, late = 0) {
    for (let i = 0; i < count; i++) {
      if (i) await new Promise((r) => setTimeout(r, late));
      yield quiet(0.2);
    }
  };

  it("plays its pieces one after another, and ends after the last, however late", async () => {
    const audio = new PageAudio();
    await audio.open({});
    try {
      for (const [late, least] of [
        [0, 780],
        [350, 1200],
      ] as const) {
        const clip = await audio.clipStream(pieces(4, late), { ms: 2000 });
        if (!clip) throw new Error("no clip");
        const from = performance.now();
        await new Promise<void>((ended) => {
          expect(audio.play(clip, { ended })?.part()).toBeLessThan(0.2);
        });
        expect(performance.now() - from).toBeGreaterThan(least);
        expect(clip.ms).toBeCloseTo(800, 0);
      }
    } finally {
      audio.close();
    }
  });

  it("is cut off at once, and told so once, though more was coming", async () => {
    const audio = new PageAudio();
    await audio.open({});
    try {
      const clip = await audio.clipStream(pieces(6, 60), { ms: 1200 });
      let ended = 0;
      const playing = clip && audio.play(clip, { ended: () => ended++ });
      await new Promise((r) => setTimeout(r, 100));
      playing?.stop();
      expect(ended).toBe(0);
      await new Promise((r) => setTimeout(r, 600));
      expect(ended).toBe(1);
    } finally {
      audio.close();
    }
  });

  it("is how a conversation says a reply, where the engine can", async () => {
    const said: string[] = [];
    const { conv } = talk(() => "It is moved. Anything else?", {
      engine: {
        hear: () => Promise.resolve(""),
        speak: () => Promise.reject(new Error("asked for the whole")),
        speakStream: (text) => {
          said.push(text);
          return pieces(2, 30);
        },
      },
    });
    await conv.start();
    await conv.send("move it");
    await until(() => said.length === 2 && conv.get().phase === "listening");
    expect(said).toEqual(["It is moved.", "Anything else?"]);
  });
});
