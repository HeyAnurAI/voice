# Adding voice to an app with @heyanurai/voice

For a coding agent (or a person) adding voice to a TypeScript app. The README has every option;
this is the shortest correct path. [Recipes](recipes.md) has whole examples for Claude, OpenAI, Ollama, the AI SDK, React and Next.js.

## What it does

A person talks; it hears them, knows when they've finished, asks your agent, says the reply as
it streams, and stops when they talk over it. The speech models run in Node, on local models by
default or [a service with your key](#hearing-and-speaking-by-a-service); a page holds the
conversation. You write one thing: the agent, a function from a line
to a reply.

- Page side, `@heyanurai/voice`: `Conversation` (the turn-taking loop), `remoteEngine`,
  `remoteAgent`.
- Node side, `@heyanurai/voice/node`: `VoiceEngine` and `defaultEngine()` (the models),
  `engineCalls()` (the engine as JSON calls, for any transport), `serve()` (a ready server).

## Install

```sh
npm install @heyanurai/voice onnxruntime-node --ignore-scripts
```

Node 22 or newer. `--ignore-scripts` skips onnxruntime-node's install script, which only fetches
GPU libraries on Linux that voice doesn't use. The models (about 830 MB, or 160 MB with
`defaultEngine({ setup: "smaller" })`) are fetched on first use from their makers, checked
against pinned hashes, and kept in one folder shared by every app on the computer.

## Pick the shape that fits the app

### 1. A Node app or script: `serve()`

The quickest. It serves a talk page, the engine and your agent on `127.0.0.1:4400`.

```ts
import { serve } from "@heyanurai/voice/node";

const server = await serve({
  // `messages` is the conversation so far, this line last.
  agent: async function* (line, { signal, messages }) {
    yield* myLlm.stream(messages, { signal }); // any stream of text
  },
});
console.log(`Talk at ${server.url}`); // the URL carries this run's key
```

### 2. A web app with a Node backend: `engineCalls()` + `Conversation`

Expose the engine as one POST route, and run `Conversation` in your page.

Server (any framework; Express-style shown):

```ts
import { defaultEngine, engineCalls } from "@heyanurai/voice/node";

const engine = defaultEngine();
await engine.setOn(true); // starts fetching the models, behind the app
const calls = engineCalls(() => engine) as Record<string, (args: unknown) => Promise<unknown>>;

app.post("/voice/:call", async (req, res) => {
  const name = req.params.call;
  // Only the engine's own calls ("constructor" is on every object), and never "set": it can
  // switch voice off, which removes the models' files.
  if (name === "set" || !Object.hasOwn(calls, name)) return res.status(404).end();
  res.json(await calls[name]!(req.body));
});
```

Page:

```ts
import { Conversation, remoteEngine } from "@heyanurai/voice";

const conversation = new Conversation({
  engine: remoteEngine(async (name, args) => {
    const res = await fetch(`/voice/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    return res.json();
  }),
  agent: async function* (line, { signal, messages }) {
    yield* myLlm.stream(messages, { signal }); // or remoteAgent(url) for an agent on a server
  },
});

conversation.subscribe(() => render(conversation.get())); // phase, caption, messages, …
await conversation.start(); // asks for the microphone
```

Protect the route as you would any other: whoever reaches it can use the engine.

### 3. Electron: the engine in main, the conversation in the renderer

```ts
// main
const calls = engineCalls(() => engine) as Record<string, (args: unknown) => Promise<unknown>>;
ipcMain.handle("voice", (_e, name: string, args: unknown) =>
  name === "set" || !Object.hasOwn(calls, name) ? null : calls[name]!(args),
);
// preload
contextBridge.exposeInMainWorld("api", {
  voice: (name: string, args: unknown) => ipcRenderer.invoke("voice", name, args),
});
// renderer
const engine = remoteEngine((name, args) => window.api.voice(name, args));
```

`serveStdio(engine)` runs the engine as a process of its own instead, answering JSON lines on
stdin and stdout.

## The agent

`(line, { signal, messages, conversationId, model, effort }) => string | Promise<string> |
AsyncIterable<string | ReplyEvent>`. Stream text as it is written: the first sentence is said
before the rest exists. Stop work when `signal` aborts (the person talked over it or asked
something else). A stream may also give `{ kind: "step", label }` (shown while a tool runs),
`{ kind: "done" }` and `{ kind: "error", message }` (said to the person).

Map `messages` to your LLM's history with `role: m.role === "agent" ? "assistant" : "user"` and
`content: m.text.slice(0, m.settled)`: a reply cut short was heard only up to `settled`.

## Hearing and speaking by a service

Local by default. With a key, a service can hear or speak instead: `deepgramHearing()`,
`openaiHearing()`, `cartesiaHearing()`, `elevenLabsSpeech()`, `cartesiaSpeech()`, `openaiSpeech()`
from `@heyanurai/voice/node`, reading `DEEPGRAM_API_KEY`, `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`
or `CARTESIA_API_KEY`. A hearing service suits
`hearTurn` (the turn that is acted on); as `hear` it is called again and again for captions.

```ts
const engine = new VoiceEngine({
  hear: moonshine(),
  hearTurn: deepgramHearing(),
  speak: elevenLabsSpeech(),
  detect: silero(),
  endTurn: smartTurn(),
});
```

## Checking it works

- `npx @heyanurai/voice` runs the talk console with Claude Code, Codex or Gemini as the agent.
- `@heyanurai/voice/devtools`: `mountDevtools(conversation)` shows each turn and where its time
  went.
- `@heyanurai/voice/testing`: `TestConversation` plays recorded speech into a real
  conversation in a browser test and gives what was heard, asked and said.

## A packaged app (Electron)

Use `defaultEngine()` rather than listing the models, and pass what the app ships: `runtime`
(the path of the ONNX runtime it bundles), `app` (its name), and on macOS `hear: "apple"` with
`appleProgram` (a built Apple speech helper) if it wants Apple speech first. `cloud: false`
keeps the services out.

## Mistakes to avoid

- Don't load the models in the browser: the engine runs in Node (or Electron's main process).
- Don't call `engine.setOn(false)` on shutdown: it removes the models' files. Use `close()`.
- Don't send whole replies at the end when the LLM streams: pass the stream through.
- The microphone needs a secure page: `https://` or `localhost`.
