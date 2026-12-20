# @heyanurai/voice

Talk to your app, with every model running on your own computer. A conversation listens,
knows when you've finished a sentence, says the reply while it is still being written, and
stops when you talk over it. Anur's voice mode is built on it.

Two halves:

- **The page** (`@heyanurai/voice`): `Conversation`, the turn-taking loop. It runs in any
  browser, with the microphone and speakers of the page.
- **Node** (`@heyanurai/voice/node`): `VoiceEngine`, which fetches and runs the models that
  hear, speak and tell a voice from noise.

The page reaches the engine through `remoteEngine(call)`, whatever carries the calls:
Electron's IPC, a socket, or the engine as a process of its own (`serveStdio`).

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
the person said this turn) and `micOn`, `muted`, `about`.

Calls: `start()`, `stop()`, `cancel()` (stop the answer), `send(text)` (a typed line),
`setTyping(typing)`, `setMic(on)`, `setMuted(muted)`, `setVoice(name)`, `announce(text)`
(said in the next quiet moment), `setAbout(label)`.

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
| `muted`                          | Start with replies shown, not said.                                                             |
| `tapUrl`                         | Where `@heyanurai/voice/tap.worklet.js` is served, for a page that allows only its own scripts. |
| `onHeard`, `onIdle`, `onMeasure` | A line about to be answered; nothing being worked on; timings for your analytics.               |

A stream may also give events: `{ kind: "text", text }`, `{ kind: "step", label }` (words
before it are said at once; the label shows while it works) and `{ kind: "done", text? }`.
An agent that calls back rather than streams can push them into a `ReplyFeed`.

Said to the conversation itself, and never asked of the agent: "say that again", "never
mind", "stop listening", "goodbye".

## The engine

```ts
import {
  VoiceEngine,
  preferApple,
  moonshine,
  parakeet,
  phonon,
  silero,
  serveStdio,
  MOONSHINE_DIR,
} from "@heyanurai/voice/node";

const onnx = "onnxruntime-node";
const engine = new VoiceEngine({
  dir: "/path/to/voice", // where the models are kept
  hear: preferApple(appleHearProgram, moonshine(onnx), MOONSHINE_DIR),
  hearTurn: parakeet(onnx), // surer, for the turn that is acted on; optional
  speak: phonon(),
  detect: silero(onnx), // optional: loudness decides without it
});
await engine.setOn(true); // fetches the models behind the app

serveStdio(engine); // or answer your page's calls with engineCalls(() => engine)
```

`setOn(false)` stops a fetch and removes the files. `look()` says what is ready and how far
a download has come.

### Parts

Each model is a part with one shape, so any of them can be swapped for another: a
`HearingPart` (sound in, words out), a `SpeakingPart` (words in, sound out) or a
`DetectingPart` (whether sound is a voice). Each says how it gets ready
(`ready({ dir, fetching, signal })`) and does its one job.

| Part              | Model                        | Size   | Licence    |
| ----------------- | ---------------------------- | ------ | ---------- |
| `appleSpeech`     | macOS 26's SpeechTranscriber | none   | macOS      |
| `moonshine(onnx)` | Moonshine base               | 63 MB  | MIT        |
| `parakeet(onnx)`  | NVIDIA Parakeet TDT 0.6B v3  | 670 MB | CC-BY-4.0  |
| `phonon()`        | Phonon 31M, through `ptts`   | 74 MB  | Apache 2.0 |
| `silero(onnx)`    | Silero VAD                   | 2 MB   | MIT        |

The models are fetched from their makers at first use, never bundled; Parakeet's licence
asks that NVIDIA be credited where it is used. `appleSpeech` needs `apple-hear`, built from
`@heyanurai/voice/apple-hear.swift`.

## Tests

`vitest run` for the rules and the engine; `pnpm test:browser` runs conversations in headless
Chromium with a fake microphone.
