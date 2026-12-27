# Recipes for @heyanurai/voice

Whole, working examples for the questions people ask most. Each one runs as written once its
package is installed. [Adding voice to an app](add-voice.md) is the short path; the README has
every option.

- [An agent on Claude (Anthropic SDK)](#an-agent-on-claude-anthropic-sdk)
- [An agent on OpenAI](#an-agent-on-openai)
- [An agent on Ollama, with no SDK](#an-agent-on-ollama-with-no-sdk)
- [Claude Code, Codex or another agent on the computer](#claude-code-codex-or-another-agent-on-the-computer)
- [An agent on the Vercel AI SDK](#an-agent-on-the-vercel-ai-sdk)
- [Showing steps while a tool runs](#showing-steps-while-a-tool-runs)
- [An agent that calls back: `ReplyFeed`](#an-agent-that-calls-back-replyfeed)
- [The agent on your server: `remoteAgent`](#the-agent-on-your-server-remoteagent)
- [React](#react)
- [Next.js (App Router)](#nextjs-app-router)
- [Commands your app answers itself: `shortcut`](#commands-your-app-answers-itself-shortcut)
- [Names hearing gets wrong: `correct`](#names-hearing-gets-wrong-correct)
- [Events, timings and analytics: `onEvent`](#events-timings-and-analytics-onevent)
- [Push to talk, typing and mute](#push-to-talk-typing-and-mute)
- [Choosing models, voices and devices](#choosing-models-voices-and-devices)
- [Speak in your own voice](#speak-in-your-own-voice)
- [Your own hearing or speaking part](#your-own-hearing-or-speaking-part)
- [A conversation on a server: `StreamAudio`](#a-conversation-on-a-server-streamaudio)
- [Phone calls: Twilio](#phone-calls-twilio)
- [Download progress and errors](#download-progress-and-errors)
- [Shutting down](#shutting-down)
- [Troubleshooting](#troubleshooting)

## An agent on Claude (Anthropic SDK)

```sh
npm install @heyanurai/voice onnxruntime-node @anthropic-ai/sdk --ignore-scripts
```

```ts
import Anthropic from "@anthropic-ai/sdk";
import { serve } from "@heyanurai/voice/node";
import type { Message } from "@heyanurai/voice";

const client = new Anthropic(); // reads ANTHROPIC_API_KEY

// The conversation so far as chat history: a reply cut short was heard only up to `settled`.
const historyOf = (messages: readonly Message[]) =>
  messages
    .filter((m) => !m.error && m.text.trim())
    .map((m) => ({
      role: m.role === "agent" ? ("assistant" as const) : ("user" as const),
      content: m.text.slice(0, m.settled),
    }));

const server = await serve({
  agent: async function* (_line, { signal, messages }) {
    const stream = client.messages.stream(
      {
        model: "claude-haiku-5-5",
        max_tokens: 400,
        system: "You are talked to by voice. Answer in one or two short spoken sentences.",
        messages: historyOf(messages),
      },
      { signal }, // talked over or stopped: the request is aborted
    );
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        yield event.delta.text; // said as it comes: the first sentence before the rest exists
      }
    }
  },
});
console.log(`Talk at ${server.url}`);
```

## An agent on OpenAI

```ts
import OpenAI from "openai";
import { serve } from "@heyanurai/voice/node";

const openai = new OpenAI(); // reads OPENAI_API_KEY

await serve({
  agent: async function* (_line, { signal, messages }) {
    const stream = await openai.chat.completions.create(
      {
        model: "gpt-4o-mini",
        stream: true,
        messages: [
          { role: "system", content: "Answer by voice: one or two short spoken sentences." },
          ...messages.map((m) => ({
            role: m.role === "agent" ? ("assistant" as const) : ("user" as const),
            content: m.text.slice(0, m.settled),
          })),
        ],
      },
      { signal },
    );
    for await (const chunk of stream) {
      const text = chunk.choices[0]?.delta?.content;
      if (text) yield text;
    }
  },
});
```

## An agent on Ollama, with no SDK

Everything stays on the computer: the speech models and the language model.

```ts
import { serve } from "@heyanurai/voice/node";

await serve({
  agent: async function* (_line, { signal, messages }) {
    const res = await fetch("http://localhost:11434/api/chat", {
      method: "POST",
      body: JSON.stringify({
        model: "qwen3:4b-instruct",
        stream: true,
        messages: messages.map((m) => ({
          role: m.role === "agent" ? "assistant" : "user",
          content: m.text.slice(0, m.settled),
        })),
      }),
      signal,
    });
    // Ollama streams one JSON object a line.
    let rest = "";
    for await (const bytes of res.body!.pipeThrough(new TextDecoderStream())) {
      rest += bytes;
      let at;
      while ((at = rest.indexOf("\n")) >= 0) {
        const line = rest.slice(0, at).trim();
        rest = rest.slice(at + 1);
        if (line)
          yield (JSON.parse(line) as { message?: { content?: string } }).message?.content ?? "";
      }
    }
  },
});
```

A command-line model works too, with no code: `npx @heyanurai/voice --agent "ollama run llama3"`,
or `commandAgent("ollama run llama3")` from `@heyanurai/voice/node`.

## Claude Code, Codex or another agent on the computer

[`@heyanurai/agents`](https://github.com/HeyAnurAI/agents) runs the person's own Claude Code, Codex,
Kiro and others through one interface: their install, their sign-in. For your own app, use it
rather than `claudeCodeAgent()` and `codexAgent()`, which are there for the talk page: it adds
permissions, more agents, and sessions that are kept and resumed.

```sh
npm install @heyanurai/voice onnxruntime-node @heyanurai/agents @agentclientprotocol/claude-agent-acp --ignore-scripts
```

```ts
import { Agents, claudeCode, type Session } from "@heyanurai/agents";
import { serve } from "@heyanurai/voice/node";

// Without a `permission` function, what the agent asks leave for is refused. It may not ask: see below.
const agents = new Agents({ agents: [claudeCode()] });

// A session for each conversation: the agent remembers what was said, so only the new line is sent.
const sessions = new Map<string, Promise<Session>>();
const sessionOf = (conversationId: string) => {
  let session = sessions.get(conversationId);
  if (!session) {
    session = agents.open({
      agent: "claude-code",
      cwd: process.cwd(), // the folder it works in
      instructions: "You are talked to by voice. Answer in one or two short spoken sentences.",
    });
    sessions.set(conversationId, session);
    session.catch(() => sessions.delete(conversationId)); // the next line tries again
  }
  return session;
};

const server = await serve({
  agent: async function* (line, { signal, conversationId }) {
    const session = await sessionOf(conversationId);
    // `signal`: talked over or stopped, the agent stops too
    for await (const event of session.send(line, { signal })) {
      if (event.type === "text") yield event.text;
      if (event.type === "tool") yield { kind: "step", label: event.tool.title };
    }
  },
});
console.log(`Talk at ${server.url}`);
```

- **It can change files and run commands.** The agent asks only when the person's own settings for
  it say to, and does the rest unasked, on words that may have been misheard. With Claude Code,
  `tools: "read"` in `open` lets it read that folder and nothing else.
- **The first line is slower,** by some seconds, as the agent starts. Lines after it aren't.
- **Another agent:** for Codex, `codex()` and `agent: "codex"`, with
  `@agentclientprotocol/codex-acp` installed in place of Claude Code's adapter. Kiro, `kiro()`
  and `agent: "kiro"`, needs no adapter, but takes no `instructions`: leave them out.
- **Quicker answers, or no tools:** see
  [An agent that only talks](https://github.com/HeyAnurAI/agents#an-agent-that-only-talks). For
  anyone but the person whose computer it is, such as a caller, use that.
- **When you're done:** `await server.close()`, then `await agents.close()`.

## An agent on the Vercel AI SDK

```ts
import { streamText } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { serve } from "@heyanurai/voice/node";

await serve({
  agent: (_line, { signal, messages }) =>
    streamText({
      model: anthropic("claude-haiku-5-5"),
      system: "Answer by voice: one or two short spoken sentences.",
      messages: messages.map((m) => ({
        role: m.role === "agent" ? ("assistant" as const) : ("user" as const),
        content: m.text.slice(0, m.settled),
      })),
      abortSignal: signal,
    }).textStream, // an AsyncIterable<string>: an Answer as it is
});
```

## Showing steps while a tool runs

An agent may yield events as well as text. A `step` says the words written so far at once and
shows its label while the tool works, so the person isn't left in silence:

```ts
import type { Agent } from "@heyanurai/voice";

const agent: Agent = async function* (line, { signal }) {
  yield "Let me look that up."; // said now
  yield { kind: "step", label: "Searching the docs" }; // shown as the caption while it works
  const found = await searchDocs(line, { signal });
  yield `I found ${found.length} pages. The first is ${found[0]?.title ?? "nothing"}.`;
  yield { kind: "done" };
};

async function searchDocs(query: string, { signal }: { signal: AbortSignal }) {
  const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal });
  return (await res.json()) as { title: string }[];
}
```

`{ kind: "error", message }` ends the answer: the message is said to the person and kept in
`messages` with `error: true`. A thrown error is treated the same way.

## An agent that calls back: `ReplyFeed`

For an SDK that gives callbacks, not a stream, push its events into a `ReplyFeed` and return it:

```ts
import { ReplyFeed, type Agent } from "@heyanurai/voice";

const agent: Agent = (line, { signal }) => {
  const feed = new ReplyFeed();
  const job = myChatClient.ask(line, {
    onToken: (text: string) => feed.push({ kind: "text", text }),
    onToolStart: (name: string) => feed.push({ kind: "step", label: name }),
    onDone: () => feed.end(),
    onError: (e: Error) => {
      feed.push({ kind: "error", message: e.message });
      feed.end();
    },
  });
  signal.addEventListener("abort", () => job.cancel()); // talked over: stop the work
  return feed;
};
```

## The agent on your server: `remoteAgent`

Keep API keys on the server. The page sends each line with `remoteAgent(url)`; the server
answers with one JSON `ReplyEvent` per line (NDJSON), as `serve` does at `/agent`.

Page:

```ts
import { Conversation, remoteAgent, remoteEngine } from "@heyanurai/voice";

const conversation = new Conversation({
  engine: remoteEngine(/* … */),
  agent: remoteAgent("/api/agent"), // POSTs { line, messages, conversationId }
});
```

Server (Node, any framework; Express shown):

```ts
import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import type { Message } from "@heyanurai/voice";

const app = express();
app.use(express.json({ limit: "1mb" }));
const client = new Anthropic();

app.post("/api/agent", async (req, res) => {
  const { messages } = req.body as { line: string; messages: Message[] };
  const stop = new AbortController();
  res.on("close", () => stop.abort()); // the page stopped reading: talked over or cancelled
  res.setHeader("content-type", "application/x-ndjson");
  try {
    const stream = client.messages.stream(
      {
        model: "claude-haiku-5-5",
        max_tokens: 400,
        messages: messages.map((m) => ({
          role: m.role === "agent" ? ("assistant" as const) : ("user" as const),
          content: m.text.slice(0, m.settled),
        })),
      },
      { signal: stop.signal },
    );
    for await (const e of stream)
      if (e.type === "content_block_delta" && e.delta.type === "text_delta")
        res.write(JSON.stringify({ kind: "text", text: e.delta.text }) + "\n");
    res.end(JSON.stringify({ kind: "done" }) + "\n");
  } catch (e) {
    if (!stop.signal.aborted) res.end(JSON.stringify({ kind: "error", message: String(e) }) + "\n");
  }
});
```

## React

`Conversation` is an external store: `subscribe` and `get` fit `useSyncExternalStore`, and
`get()` gives a new object only when something changed.

```tsx
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Conversation, remoteAgent, remoteEngine } from "@heyanurai/voice";

const engine = remoteEngine(async (name, args) => {
  const res = await fetch(`/voice/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  return res.json();
});

export function VoiceChat() {
  const conversation = useMemo(
    () => new Conversation({ engine, agent: remoteAgent("/api/agent") }),
    [],
  );
  // The third argument is for a server render (Next.js): without it, the build fails.
  const state = useSyncExternalStore(conversation.subscribe, conversation.get, conversation.get);
  useEffect(() => () => conversation.stop(), [conversation]); // closes the mic on unmount

  return (
    <div>
      <button onClick={() => (state.on ? conversation.stop() : void conversation.start())}>
        {state.on ? "Stop" : "Talk"}
      </button>
      <p>
        {state.phase}: {state.caption}
      </p>
      <ul>
        {state.messages.map((m) => (
          <li key={m.id}>
            <b>{m.role === "user" ? "You" : "Agent"}:</b> {m.text}
            {m.interrupted ? " (cut short)" : ""}
            {m.ms ? ` · ${Math.round(m.ms)} ms` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}
```

A level meter for the microphone: `conversation.onLevel((level) => …)` (0 to 1, many times a
second, kept out of the state on purpose); `onAgentLevel` for the reply.

## Next.js (App Router)

The engine runs in Node, never in the browser or on the Edge runtime. One route gives the page
every engine call:

```ts
// app/voice/[call]/route.ts
import { defaultEngine, engineCalls, type VoiceEngine } from "@heyanurai/voice/node";

export const runtime = "nodejs";

// Made on the first call, not on import: `next build` imports this file too.
let engine: VoiceEngine | null = null;
const calls = engineCalls(() => {
  if (!engine) {
    engine = defaultEngine();
    void engine.setOn(true); // starts fetching the models once, behind the app
  }
  return engine;
}) as Record<string, (args: unknown) => Promise<unknown>>;

export async function POST(req: Request, { params }: { params: Promise<{ call: string }> }) {
  const { call } = await params;
  // "set" can switch voice off, which removes the models' files: keep it from the page.
  if (call === "set" || !Object.hasOwn(calls, call)) return new Response(null, { status: 404 });
  return Response.json(await calls[call]!(await req.json()));
}
```

Keep the package out of the server bundle, so Node loads it as published (bundled, the build
fails on onnxruntime-node's native addon):

```ts
// next.config.ts
import type { NextConfig } from "next";

const config: NextConfig = { serverExternalPackages: ["@heyanurai/voice"] };

export default config;
```

Run the page component above with `"use client"`. The whole app is in
[`examples/nextjs`](https://github.com/HeyAnurAI/voice/tree/main/examples/nextjs).

## Commands your app answers itself: `shortcut`

Lines the app can act on at once, with no agent and no wait. Return what to say, or `null` to
ask the agent:

```ts
const conversation = new Conversation({
  engine,
  agent,
  shortcut: (line) => {
    if (/^(dark|light) mode\b/i.test(line)) {
      const dark = /^dark/i.test(line);
      document.documentElement.classList.toggle("dark", dark);
      return dark ? "Dark mode on." : "Light mode on.";
    }
    return null;
  },
});
```

The conversation's own commands ("never mind", "say that again", "stop listening", "goodbye")
work without this; `commands: false` turns them off where those words are content.

## Names hearing gets wrong: `correct`

```ts
import { Conversation, namesFixed } from "@heyanurai/voice";

const names = ["Waitlist email", "Kubernetes", "Priyanka"];
const conversation = new Conversation({
  engine,
  agent,
  correct: (heard) => namesFixed(heard, names), // "weightless d-mail" → "Waitlist email"
  name: "Anur", // what people call the assistant: "okay Anur, never mind" still works
});
```

## Events, timings and analytics: `onEvent`

```ts
const conversation = new Conversation({
  engine,
  agent,
  onEvent: (e) => {
    if (e.kind === "turn") console.log("last word to first sound", e); // each turn's timings
    if (e.kind === "interrupted") analytics.track("voice_interrupted");
    if (e.kind === "error") console.error("agent failed:", e.message);
    if (e.kind === "dropped") console.debug("not a message:", e.heard, e.why);
  },
});
```

Every event has `kind` and `at` (milliseconds since 1970): `started`, `heard`, `asked`, `step`,
`words`, `speaking`, `interrupted`, `stopped`, `idle`, `hearing`, `turn`, `error`, `dropped`,
`ended`. `onEvent(tell)` on a running conversation adds a listener later.

## Push to talk, typing and mute

```ts
await conversation.start(); // asks for the microphone once
await conversation.setMic(false); // closed until the key is held

window.addEventListener("keydown", (e) => {
  if (e.code === "Space" && !e.repeat) void conversation.setMic(true);
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") void conversation.setMic(false);
});

await conversation.send("What changed today?"); // a typed line, answered like a spoken one (while listening)
conversation.setTyping(true); // the person is typing: what the mic hears meanwhile is not a turn
conversation.setMuted(true); // replies shown, not said
conversation.cancel(); // stop the answer under way
conversation.announce("Your build finished."); // said in the next quiet moment
```

Turn-taking is tuned with `turnTaking`: `{ pauseMs: 1200 }` for slower speakers,
`{ interruptions: false }` so talking over a reply doesn't stop it, and `backchannels` for more
"mm-hm"s that never interrupt.

## Choosing models, voices and devices

```ts
import {
  VoiceEngine,
  moonshine,
  parakeet,
  phonon,
  silero,
  smartTurn,
  appleSpeech,
  deepgramHearing,
} from "@heyanurai/voice/node";

const engine = new VoiceEngine({
  hear: moonshine(), // quick, for captions as they talk
  hearTurn: parakeet(), // surer, for the turn that is acted on
  speak: phonon(),
  detect: silero(),
  endTurn: smartTurn(),
  choices: { hear: [appleSpeech()], hearTurn: [deepgramHearing()] },
});
await engine.setOn(true);
await engine.choose("hear", "apple-speech"); // remembered for the next run
console.log(engine.voices().map((v) => v.name));
```

The smaller setup (about 160 MB rather than 830 MB): `defaultEngine({ setup: "smaller" })`.

On the page:

```ts
import { audioDevices } from "@heyanurai/voice";

const { microphones, speakers } = await audioDevices(); // labels show once the mic is allowed
await conversation.setMicrophone(microphones[0]?.id);
await conversation.setSpeaker(speakers[0]?.id);
conversation.setVoice((await engine.voices())[1]?.name); // engine: the page's remoteEngine
```

## Speak in your own voice

Phonon speaks in a voice made from a recording, given as a voice file (`.safetensors`):

```ts
import { VoiceEngine, moonshine, phonon } from "@heyanurai/voice/node";

const engine = new VoiceEngine({
  hear: moonshine(),
  speak: phonon({
    voices: [
      { name: "Me", file: "voices/me.safetensors" },
      { name: "Me, slower", file: "voices/slow.safetensors" },
    ],
  }),
});
await engine.speak("Hello.", { voice: "Me, slower", piece: (wav) => play(wav) });
```

They are the first of `engine.voices()`, and the first of them speaks unless another is picked, by
`voice` here or in `Conversation`. Each needs a name no other voice has, Phonon's included. A
relative path is from where the app runs. A file that is missing or broken gives that voice an
`error` in `engine.voices()`; it says nothing until that is fixed, and the others still speak.

**Clone only a voice you have the person's permission to use.** To make the file, record about 10
seconds of clear speech. Gradium, who make Phonon, turn it into a voice file: that uploads the
recording to them once and keeps the voice in your account there. Speaking uploads nothing. With
[uv](https://docs.astral.sh/uv/) and a key from [Gradium Studio](https://studio.gradium.ai):

```sh
GRADIUM_API_KEY=... uv run https://raw.githubusercontent.com/gradium-ai/xn-ptts/main/scripts/clone-voice.py me.wav --lang en -o voices/me.safetensors
```

**"was made for another version of Phonon":** Gradium's service now makes files with a newer voice
encoder than the released model was made for
([their issue](https://github.com/gradium-ai/xn-ptts/issues/509)). Such a file still speaks here,
but may sound less like the person. Make it again once that is fixed.

## Your own hearing or speaking part

Any model can stand in for one: give the part's shape. A speaking part that calls your own TTS
server, which answers with a WAV:

```ts
import { VoiceEngine, moonshine, type SpeakingPart } from "@heyanurai/voice/node";

const myTts: SpeakingPart = {
  name: "my-tts",
  label: "My TTS",
  sendsTo: "tts.internal", // shown to people: what is said leaves this computer
  voices: [{ name: "alto", about: "Warm, British", language: "en" }],
  ready: async () => {}, // nothing to fetch
  speak: async (text, { piece, voice }) => {
    const res = await fetch("http://tts.internal/speak", {
      method: "POST",
      body: JSON.stringify({ text, voice: voice ?? "alto" }),
    });
    piece(new Uint8Array(await res.arrayBuffer())); // a WAV
  },
};

const engine = new VoiceEngine({ hear: moonshine(), speak: myTts });
```

A TTS that streams can be played as it comes: when the context has `stream: true`, call `piece`
with each stretch of sound (a WAV each) as it is made. Without it, give the whole as one piece.

A `HearingPart` is the same with `hear: (pcm, context) => Promise<string>`, `pcm` being 16 kHz
mono `Float32Array`; give `bytes` and `has()` when it fetches files, so progress shows.

## A conversation on a server: `StreamAudio`

A `Conversation` runs in Node too, on sound from anywhere: a socket, a device, a file. Give
`receive` the person's sound as it comes, all of it, the quiet too; `send` is given what is said,
in real time. Both are 16-bit PCM at 16 kHz, one channel.

```ts
import { Conversation } from "@heyanurai/voice";
import { defaultEngine, localEngine, StreamAudio } from "@heyanurai/voice/node";
import type { WebSocket } from "ws";

const engine = defaultEngine();
await engine.setOn(true); // the models are fetched the first time

export async function talk(socket: WebSocket) {
  const audio = new StreamAudio({
    send: (pcm) => socket.send(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)),
    // Talked over: the other end drops what it was sent and hasn't played yet.
    cut: () => socket.send("cut"),
  });
  const conversation = new Conversation({
    engine: localEngine(engine),
    agent: (line) => `You said ${line}`,
    audio,
  });
  socket.on("message", (data: Buffer) =>
    audio.receive(new Int16Array(new Uint8Array(data).buffer)),
  );
  socket.on("close", () => conversation.stop());
  await conversation.start();
}
```

What comes in should have no echo of what goes out: a page's microphone has it taken out by the
browser, and here nothing does.

One engine serves them all: each `localEngine(engine)` follows its own person, and the loaded
models (about 1.5 GB in memory) are shared. On an Apple M4, with eight conversations going, each
person saying a line every six seconds or so, a reply began about 0.8 s after the last word,
against 0.6 s with one to four; with sixteen it was 2.8 s.

## Phone calls: Twilio

`twilioCalls` answers a Twilio number: each call is a conversation of its own, all on one engine.
Your server gives it two things, Twilio's `POST` for each call and the WebSocket its sound comes on:

```ts
import { defaultEngine, twilioCalls } from "@heyanurai/voice/node";

const calls = twilioCalls({
  engine,
  authToken: process.env.TWILIO_AUTH_TOKEN ?? "",
  url: "https://voice.example.com/call", // the number's incoming calls, with POST
  soundUrl: "wss://voice.example.com/sound",
  conversation: (call) => ({
    greeting: "Hi, this is the clinic. How can I help?",
    agent: (line, turn) => answer(line, turn, { onBye: call.hangUp }), // call.from: who it is
  }),
});

const xml = calls.answer(fields, signature); // POST /call: null is a 403, else text/xml
calls.connect(socket); // a WebSocket opened at /sound (the ws package's)
```

[`examples/twilio`](../examples/twilio) is the whole server.

- **It is new:** tried against a stand-in for Twilio, not yet on a real phone line.
- **Who gets in:** only a request signed with your Auth Token is answered, and each call's sound
  needs a key made for it, good once. But anyone may call the number, so give the agent nothing to
  do that a stranger shouldn't: never `claudeCodeAgent()` or another that can change your files.
- **Ending a call:** the caller hangs up or says "goodbye", nobody speaks for five minutes, or the
  agent calls `call.hangUp()`, which waits for what is being said.
- **A Twilio trial isn't enough:** trials block a call's live sound (`<Stream>`), and their shared
  number's requests come unsigned, so they get a 403. It needs an upgraded account and its own number.
- **How many at once:** eight unless you give `most`; the next hears a busy line.
- **What leaves the computer:** the call's sound goes through Twilio, as any call to the number does.

## Download progress and errors

```ts
await engine.setOn(true);
const timer = setInterval(async () => {
  const { progress, parts, errors } = await engine.status();
  console.log(progress, parts, errors); // how far, each role's state, why a part isn't ready
}, 500);
```

From a page, the same is `remoteEngine(call).status()`. The first run fetches the models from
their makers, each checked against its published hash, into `defaultVoiceDir()` (shared by every
app using the package); `new VoiceEngine({ dir })` keeps them elsewhere.

## Shutting down

```ts
conversation.stop(); // page: closes the microphone and stops the answer
await server.close(); // serve(): stops answers under way and lets go of the engine
await engine.close(); // your own engine: lets go of loaded models; the files stay
```

`engine.setOn(false)` is for a "turn voice off" setting: it also removes the models' files.

## Troubleshooting

- **No microphone prompt:** the page must be secure, `https://` or `localhost`, and `start()`
  must follow a click (browsers ask only after one).
- **"Refused to load the script" (a Content-Security-Policy):** serve
  `@heyanurai/voice/tap.worklet.js` yourself and give its URL as `tapUrl`.
- **Nothing is said on Linux:** Phonon needs glibc 2.35 or newer (Ubuntu 22.04, Debian 12), and
  AVX2 on x64. Without them `defaultEngine()` speaks with eSpeak NG, which has to be installed
  (`apt install espeak-ng`); or give a service with `elevenLabsSpeech()` or `openaiSpeech()`.
  In a slim container, Phonon also needs `ca-certificates` to fetch its model.
- **`Cannot find module 'onnxruntime-node'`:** install it beside the package; it is a peer.
- **Replies are cut off when someone coughs:** raise `turnTaking.pauseMs`, add the words to
  `turnTaking.backchannels`, or give `detect: silero()` so noise isn't taken for a voice.
- **The agent answers markdown aloud:** replies are cleaned for speaking (`spokenText`), but ask
  the model for short spoken sentences in its system prompt.
- **What happened on a turn:** `mountDevtools(conversation)` from `@heyanurai/voice/devtools`
  shows each turn and where its time went.
