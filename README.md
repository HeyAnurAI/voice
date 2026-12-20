<img src="brand/logo.svg" width="72" height="72" alt="">

# @heyanurai/voice

Talk to your app, with every model running on your own computer. A conversation listens,
knows when you've finished a sentence, says the reply while it is still being written, and
stops when you talk over it. Anur's voice mode is built on it; the logo is Anur's sphere,
speaking (`scripts/logo.mjs`).

Two halves:

- **The page** (`@heyanurai/voice`): `Conversation`, the turn-taking loop. It runs in any
  browser, with the microphone and speakers of the page.
- **Node** (`@heyanurai/voice/node`): `VoiceEngine`, which fetches and runs the models that
  hear, speak and tell a voice from noise.

The page reaches the engine through `remoteEngine(call)`, whatever carries the calls:
Electron's IPC, a socket, or the engine as a process of its own (`serveStdio`).

## Try it

```sh
npm install @heyanurai/voice onnxruntime-node
npx voice
```

Open http://localhost:4400 and press Talk. The page is a console: the conversation as it
goes, with each reply's latency; who answers; which models hear and speak, and the voice;
your microphone and speakers; and every event as it happens. The first run fetches the models
(about 800 MB) behind it, and the page shows how far along they are.

Claude Code, Codex and Gemini are offered when they are installed (Claude Code keeps one
session for the whole conversation), and Echo, which says back what it heard. Pick each one's
model and effort on the page: Claude Code begins on Haiku at low effort, which answers in
about two seconds, and Codex on the first model its catalog lists, at low. An agent that fails
says why, rather than nothing. `--agent` adds
any other command: each line you say goes to its stdin, and what it prints is said back as it
comes (`ollama run llama3`, your own script). The page can only pick from these; it can't run
a command of its own.

Agents run as their own command-line tools, in the folder you start `voice` in, with whatever
they are set up with there: Claude Code's hooks, MCP servers and skills included.

## A server

`serve` gives the same thing from your own code: a talk page at `/`, the engine at
`POST /engine/<call>`, and your agent at `POST /agent`.

```ts
import { serve } from "@heyanurai/voice/node";

const server = await serve({
  agent: async function* (line, { signal }) {
    const reply = await llm.stream({ prompt: line, signal });
    for await (const chunk of reply) yield chunk.text;
  },
});
console.log(`Talk at ${server.url}`);
```

| Option   | What                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------ |
| `agent`  | Answers each line, as a `Conversation`'s agent does.                                             |
| `agents` | Agents the page picks among, the first chosen (`installedAgents()`). Echo when neither is given. |
| `engine` | A `VoiceEngine`. The models that come with this package when left out (`defaultEngine()`).       |
| `port`   | 4400 by default; 0 for any free port.                                                            |
| `host`   | `127.0.0.1` by default: this computer only.                                                      |

An agent is given the model and effort picked for it on each line (`turn.model`,
`turn.effort`); an `AgentChoice` says which it offers (`models`, `efforts`, `defaults`), and the
server takes only those. `installedAgents()`, `claudeCodeAgent()` and `codexAgent()` are the
ones the CLI offers.

`commandAgent("claude -p")` makes any command-line tool the agent. A run has no memory of the
one before unless the tool keeps its own.

It answers only this computer, refuses requests from other websites (their `Origin`) and from
names pointed at it from outside (its `Host`), and never lets the page switch the engine off.
Give `host` only on a network you trust: whoever reaches it can talk to your agent.

Your own page can talk to it too: `remoteEngine` with each call as a `POST` to
`/engine/<call>`, and `remoteAgent("/agent")`, which reads the answer as it streams.

## A conversation

```ts
import { Conversation, remoteEngine } from "@heyanurai/voice";

const conversation = new Conversation({
  // Each call to the engine, however your app carries it.
  engine: remoteEngine((name, args) => window.api.voice(name, args)),
  // What answers: a string, a promise of one, or a stream of text.
  agent: async function* (line, { signal }) {
    const reply = await llm.stream({ prompt: line, signal });
    for await (const chunk of reply) yield chunk.text;
  },
});

conversation.subscribe(() => render(conversation.get()));
await conversation.start(); // asks for the microphone
```

`get()` gives the state to draw: `phase` (`listening`, `working` or `speaking`), `caption`
(the words as they are heard, what is being done, or the reply as it is said), `heard` (what
the person said this turn), `messages` (every turn so far, the agent's growing as it is said,
with its latency and whether it was cut short) and `micOn`, `muted`, `about`.

Calls: `start()`, `stop()`, `cancel()` (stop the answer), `send(text)` (a typed line),
`setTyping(typing)`, `setMic(on)`, `setMuted(muted)`, `setVoice(name)`, `setFillers(list)`,
`setMicrophone(id)`, `setSpeaker(id)` (from `audioDevices()`), `announce(text)` (said in the
next quiet moment), `setAbout(label)`; `onLevel` and `onAgentLevel` for meters.

### Options

| Option                           | What                                                                                            |
| -------------------------------- | ----------------------------------------------------------------------------------------------- |
| `engine`                         | Hears and speaks: `remoteEngine(call)`, or your own `Engine`.                                   |
| `agent`                          | Answers a line: `(line, { signal }) => string \| Promise<string> \| AsyncIterable`.             |
| `shortcut`                       | Lines your app answers itself, at once: what to say back, or `null` to ask the agent.           |
| `correct`                        | Puts right what was heard, such as names hearing gets wrong (`namesFixed` helps).               |
| `fillers`                        | What is said while an answer takes a moment. `false` for none; `FILLERS` by default.            |
| `voice`                          | Which of the engine's voices to speak in.                                                       |
| `name`                           | What people call the assistant, so "okay Anur, never mind" still works.                         |
| `microphone`, `speaker`          | Which devices, by `audioDevices()` id; the page's own when left out.                            |
| `onEvent`                        | Each thing that happens (heard, asked, step, first words, speaking, interrupted), for a log.    |
| `muted`                          | Start with replies shown, not said.                                                             |
| `tapUrl`                         | Where `@heyanurai/voice/tap.worklet.js` is served, for a page that allows only its own scripts. |
| `onHeard`, `onIdle`, `onMeasure` | A line about to be answered; nothing being worked on; timings for your analytics.               |

A stream may also give events: `{ kind: "text", text }`, `{ kind: "step", label }` (words
before it are said at once; the label shows while it works) and `{ kind: "done", text? }`.
An agent that calls back rather than streams can push them into a `ReplyFeed`, and one that
runs on a server is `remoteAgent(url)`.

Said to the conversation itself, and never asked of the agent: "say that again", "never
mind", "stop listening", "goodbye".

## The engine

```ts
import {
  VoiceEngine,
  parakeet,
  phonon,
  preferApple,
  moonshine,
  silero,
  serveStdio,
  MOONSHINE_DIR,
} from "@heyanurai/voice/node";

const engine = new VoiceEngine({
  hear: preferApple(appleHearProgram, moonshine(), MOONSHINE_DIR), // or just moonshine()
  hearTurn: parakeet(), // surer, for the turn that is acted on; optional
  speak: phonon(),
  detect: silero(), // optional: loudness decides without it
});
await engine.setOn(true); // fetches the models it doesn't have yet, behind the app

serveStdio(engine); // or answer your page's calls with engineCalls(() => engine)
```

The engine fetches the models itself, from their makers, each checked against its published hash; you never download anything by hand. They are kept in `defaultVoiceDir()`, this computer's own place for app data, shared by every app using this package (pass `dir` to keep them elsewhere). The parts load `onnxruntime-node`, installed beside this package (pass another runtime's name or path to the part). `setOn(false)` stops a fetch and removes the files. `look()` says what is ready and how far
a download has come.

Nothing is downloaded when a part is given: only the chosen ones, once voice is on. Offer
others with `choices`, and switch with `choose`, which fetches the new one at once and is
remembered for the next run:

```ts
const engine = new VoiceEngine({
  hear: moonshine(),
  speak: phonon(),
  choices: { hear: [appleSpeech()] },
});
await engine.models(); // each role: its parts, which is chosen, which are here
await engine.choose("hear", "apple-speech");
engine.voices(); // the speaking part's voices, for a picker
```

A page reaches all of this through `remoteEngine(call)`: `status()`, `models()`,
`choose(role, name)` and `voices()`.

### Parts

Each model is a part with one shape, so any of them can be swapped for another: a
`HearingPart` (sound in, words out), a `SpeakingPart` (words in, sound out) or a
`DetectingPart` (whether sound is a voice). Each says how it gets ready
(`ready({ dir, fetching, signal })`) and does its one job. For a picker it may also give a
`label`, `about`, `licence`, `has()` (whether its files are here) and, to speak, `voices`.

| Part              | Model                        | Size   | Licence    |
| ----------------- | ---------------------------- | ------ | ---------- |
| `appleSpeech`     | macOS 26's SpeechTranscriber | none   | macOS      |
| `moonshine(onnx)` | Moonshine base               | 63 MB  | MIT        |
| `parakeet(onnx)`  | NVIDIA Parakeet TDT 0.6B v3  | 670 MB | CC-BY-4.0  |
| `phonon()`        | Phonon 31M, through `ptts`   | 74 MB  | Apache 2.0 |
| `silero(onnx)`    | Silero VAD                   | 2 MB   | MIT        |

The models are fetched from their makers at first use, never bundled; Parakeet's licence
asks that NVIDIA be credited where it is used. `appleSpeech()` builds its small helper from
`@heyanurai/voice/apple-hear.swift` the first time it gets ready, with Xcode's command line
tools; give it a built program's path to skip that.

## Tests

`pnpm test` for the rules, the engine and the server; `pnpm test:browser` runs conversations in
headless Chromium with a fake microphone; `pnpm test:e2e` builds the package and talks to its
talk page.

## Releasing

Raise `version` in `package.json` in a commit on `main`, then `pnpm release`: it checks the
tree is clean and up to date, runs every test, builds, publishes to npm and tags the version. It needs `npm login` as a member of the `heyanurai` organization.
