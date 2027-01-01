<img src="brand/logo.svg" width="72" height="72" alt="">

# @heyanurai/voice

[![npm](https://img.shields.io/npm/v/@heyanurai/voice)](https://www.npmjs.com/package/@heyanurai/voice)
[![CI](https://github.com/HeyAnurAI/voice/actions/workflows/ci.yml/badge.svg)](https://github.com/HeyAnurAI/voice/actions/workflows/ci.yml)
[![types](https://img.shields.io/npm/types/@heyanurai/voice)](https://www.npmjs.com/package/@heyanurai/voice)
[![license](https://img.shields.io/npm/l/@heyanurai/voice)](LICENSE)

Add voice to your TypeScript app, as Pipecat does for Python. You give it your agent, anything
that streams a reply, and it runs the conversation: it listens, knows when the person has finished
a sentence, starts saying the reply while it's still being written, and stops when they talk over
it.

Speech runs where you choose, and each part can be changed alone:

- **On local models, by default:** free, with no keys. What people say stays on the computer it runs
  on, unless your agent sends it.
- **On a service, with your key:** [Deepgram, OpenAI, ElevenLabs or Cartesia](#services-with-your-key)
  hears or speaks instead.

```ts
import { serve } from "@heyanurai/voice/node";

const server = await serve({
  agent: async function* (line, { signal }) {
    yield* myAgent.stream(line, { signal }); // your app's own answer, as it's written
  },
});
console.log(`Talk at ${server.url}`);
```

It works in the browser, in Electron and in Node; [A server](#a-server) and
[A conversation](#a-conversation) show how, [heyanur.ai/voice](https://heyanur.ai/voice) gives the overview, and [Adding voice to an app](docs/add-voice.md) is
the short path for a coding agent: it ships in the package too. [Recipes](docs/recipes.md) has whole examples: Claude, OpenAI, Ollama, the AI SDK and Claude Code or Codex as the agent, React, Next.js, push to talk, your own model. [Examples](examples) are apps to run and copy: [a Node script](examples/node), [Next.js](examples/nextjs) and [Electron](examples/electron). `npx @heyanurai/voice` is the same thing with a talk
page and your coding agents already plugged in, to try it before you build on it.

<img src="docs/console.png" alt="The talk console: a conversation with Claude Code, each reply's latency, and the agent, model, voice and device settings">

## Try it

```sh
npx @heyanurai/voice
```

Run it in the folder you want the agent to work in; the page opens in your browser, and you
press Talk. Nothing is added to that folder. `npx @heyanurai/voice@latest` gets a newer version,
and it says when there is one.

To build on it, add it to your project (`pnpm add` in a pnpm project; npm can't install into one):

```sh
npm install @heyanurai/voice onnxruntime-node --ignore-scripts
```

`--ignore-scripts` skips onnxruntime-node's install script, which only fetches GPU libraries on Linux that voice
doesn't use, and the npm warning about it.

- **Who answers:** Claude Code, Codex and Gemini when they're installed, each with its model and
  effort (Claude Code starts on Haiku at low effort, about two seconds a reply), and Echo, which
  says back what it heard. `--agent "<command>"` adds any other: each line goes to its stdin, and
  what it prints is said as it comes (`ollama run llama3`, your own script).
- **What hears and speaks:** pick the models and the voice on the page. The first run fetches
  them (about 830 MB with every model; a smaller setup is offered the first time) and shows how
  far along it is.
- **What you see:** the conversation with each reply's latency, a metrics tab, and every event.
- **Where it runs:** agents run as their own command-line tools in the folder you start `voice`
  in, with whatever they're set up with there (Claude Code's hooks, MCP servers and skills too).
  The page only picks from the list; it can't run a command of its own.

## With Claude Code

A Claude Code plugin adds voice to your app for you: it picks the shape that fits (a Node app,
a web app with a Node backend, Electron), installs the package, wires your own LLM or agent in
as the streaming agent, and checks the engine answers. In Claude Code:

```
/plugin marketplace add HeyAnurAI/voice
/plugin install add-voice@heyanurai
```

Then ask it to add voice to your app, or run `/add-voice:add-voice`.

## Requirements

- Node 22 or newer.
- macOS, Windows, or Linux with glibc 2.35 or newer (Ubuntu 22.04, Debian 12), on x64 (with AVX2) or
  ARM64. On an older Linux, eSpeak NG speaks instead: `apt install espeak-ng`.
- About 800 MB of disk for the models, fetched on first use from their makers.
- Apple speech, optional: macOS 26 and Xcode's command line tools (it builds a small helper once).

## How it fits together

- **The page** (`@heyanurai/voice`): `Conversation`, the turn-taking loop. It runs in any
  browser, with the page's microphone and speakers; or in Node, on
  [sound from anywhere](docs/recipes.md#a-conversation-on-a-server-streamaudio), as
  [a phone call through Twilio](docs/recipes.md#phone-calls-twilio).
- **Node** (`@heyanurai/voice/node`): `VoiceEngine`, which fetches and runs the models that
  hear, speak and tell a voice from noise; and `serve`, the server behind `npx voice`.

The page reaches the engine through `remoteEngine(call)`, whatever carries the calls:
Electron's IPC, a socket, or the engine as a process of its own (`serveStdio`).

## How quickly it answers

Everything on one Mac (an M4 with 16 GB): the default setup's models (Moonshine, Parakeet,
Silero, Smart Turn, Phonon) and Qwen3 4B Instruct in Ollama as the agent. Forty short lines
(commands and questions) were said to a real conversation in five ElevenLabs voices, American,
British and Australian: 186 turns timed. The 14 commands ("stop", "that's enough") are the
conversation's own and have no reply to time.

|                                                   | Median     | p90        |
| ------------------------------------------------- | ---------- | ---------- |
| **From the last word to the reply's first sound** | **1.09 s** | **1.61 s** |
| Waiting for the turn to end                       | 0.46 s     | 0.63 s     |
| Hearing the turn (during that wait)               | 0.15 s     | 0.25 s     |
| The agent's first word                            | 0.07 s     | 0.10 s     |
| The agent's first sentence                        | 0.32 s     | 0.66 s     |
| Its first sound, once the sentence is written     | 0.23 s     | 0.35 s     |
| Hearing + first word + first sound                | 0.48 s     | 0.63 s     |

The last row is how [Micdrop's local figures](https://micdrop.dev/docs/local-models/performance)
add up (0.5 to 0.6 s on an M2): it leaves out the wait for the turn to end and the time to write
the first sentence, which the first row counts. Parakeet hears each turn while the pause is
still being waited out, so the surer model costs no time at the end.

One run on one Mac, of short lines, with a short spoken-answer prompt: time it on yours with
`scripts/latency` (it needs the models and Ollama).

## A server

`serve` gives the same thing from your own code: a talk page at `/`, the engine at
`POST /engine/<call>`, and your agent at `POST /agent`.

```ts
import { serve } from "@heyanurai/voice/node";

const server = await serve({
  // `messages` is the conversation so far, this line last: what an LLM needs to keep context.
  agent: async function* (line, { signal, messages }) {
    const history = messages.map((m) => ({
      role: m.role === "agent" ? "assistant" : "user",
      content: m.text.slice(0, m.settled), // a reply cut short was heard only this far
    }));
    const reply = await llm.stream({ messages: history, signal });
    for await (const chunk of reply) yield chunk.text;
  },
});
console.log(`Talk at ${server.url}`); // carries this run's key
```

| Option   | What                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------ |
| `agent`  | Answers each line, as a `Conversation`'s agent does, given the conversation so far.              |
| `agents` | Agents the page picks among, the first chosen (`installedAgents()`). Echo when neither is given. |
| `engine` | A `VoiceEngine`. The models that come with this package when left out (`defaultEngine()`).       |
| `port`   | 4400 by default; 0 for any free port.                                                            |
| `host`   | `127.0.0.1` by default: this computer only.                                                      |

An agent is given the model and effort picked for it on each line (`turn.model`,
`turn.effort`); an `AgentChoice` says which it offers (`models`, `efforts`, `defaults`), and the
server takes only those. `installedAgents()`, `claudeCodeAgent()` and `codexAgent()` are the
ones the CLI offers. Each keeps the conversation, so "and the other one?" is understood: it goes
on in the conversation its tool says it kept, and begins a new one if that's gone. Claude Code's
reply is said as it is written, and its next run is started as each answer ends, so it is ready
when the next line comes (`claudeCodeAgent({ startAhead: false })` for none waiting).

For Claude Code, Codex and other agents in an app of your own, use
[`@heyanurai/agents`](docs/recipes.md#claude-code-codex-or-another-agent-on-the-computer), which adds
permissions, more agents and sessions that are kept.

`commandAgent("claude -p")` makes any command-line tool the agent. A run has no memory of the
one before unless the tool keeps its own.

Only you can talk to it. `server.url` carries a key made for this run; the page keeps it as a
cookie, and any other call gives it as `x-voice-key` (`server.key`). Without it, another program
or person on this computer, or on your network with `host`, gets nowhere. It also refuses other
websites (their `Origin`) and names pointed at it from outside (its `Host`), and never lets the
page switch the engine off. `server.close()` stops any answer under way, and any agent's run
waiting for a line (`AgentChoice.close`).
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
  // `messages` is the conversation so far, this line last: what an LLM needs to keep context.
  agent: async function* (line, { signal, messages }) {
    const history = messages.map((m) => ({
      role: m.role === "agent" ? "assistant" : "user",
      content: m.text.slice(0, m.settled), // a reply cut short was heard only this far
    }));
    const reply = await llm.stream({ messages: history, signal });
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
next quiet moment), `setAbout(label)`; `onLevel` and `onAgentLevel` for meters; `onEvent(tell)`
for events, as the option gives them, to something added later.

### Options

| Option                  | What                                                                                                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine`                | Hears and speaks: `remoteEngine(call)`, or your own `Engine`.                                                                                                              |
| `agent`                 | Answers a line: `(line, { signal, messages, conversationId }) => string \| Promise<string> \| AsyncIterable`.                                                              |
| `shortcut`              | Lines your app answers itself, at once: what to say back, or `null` to ask the agent.                                                                                      |
| `correct`               | Puts right what was heard, such as names hearing gets wrong (`namesFixed` helps).                                                                                          |
| `fillers`               | What is said while an answer takes a moment. `false` for none; `FILLERS` by default.                                                                                       |
| `voice`                 | Which of the engine's voices to speak in.                                                                                                                                  |
| `name`                  | What people call the assistant, so "okay Anur, never mind" still works.                                                                                                    |
| `microphone`, `speaker` | Which devices, by `audioDevices()` id; the page's own when left out.                                                                                                       |
| `onEvent`               | Each thing that happens: started, heard, asked, step, first words, speaking, interrupted, idle, error, and each turn's timings.                                            |
| `turnTaking`            | `{ pauseMs, interruptions, backchannels }`: how long a pause ends a turn (800), whether talking over a reply stops it (true), and more of what people say while listening. |
| `commands`              | Whether "never mind", "say that again", "stop listening" and "goodbye" work (true); false where those words are content.                                                   |
| `muted`                 | Start with replies shown, not said.                                                                                                                                        |
| `tapUrl`                | Where `@heyanurai/voice/tap.worklet.js` is served, for a page that allows only its own scripts.                                                                            |

A stream may also give events: `{ kind: "text", text }`, `{ kind: "step", label }` (words
before it are said at once; the label shows while it works), `{ kind: "done", text? }` and
`{ kind: "error", message }` (said to the person, and kept in `messages` as an error). The
agent's `signal` aborts when the answer isn't wanted any more: stopped, talked over, or
followed by another line.
An agent that calls back rather than streams can push them into a `ReplyFeed`, and one that
runs on a server is `remoteAgent(url)`.

Said to the conversation itself, and never asked of the agent: "say that again", "never
mind", "stop listening", "goodbye".

Talking over a reply stops it when the words are the person's own: "wait", "stop", "what about
pricing". What people say while they listen ("mm-hm", "I see", "sounds good", "got it", "sí,
claro") never does, alone or together; `BACKCHANNELS` lists them for English, Spanish, French,
German, Italian and Portuguese, and `turnTaking.backchannels` adds your own.

A turn ends when the person has finished. Where the engine can tell by the sound (its
`finished`, Smart Turn in the engine below), a turn that sounds finished is answered a third of a
second after the sound drops, and one that clearly hangs mid-thought ("can you summarize… um") is
waited on longer. Otherwise a pause of `pauseMs` ends it, a short answer ("no", "not yet") too,
longer when the words stop mid-thought ("tell me more about"). A line that ends on a number or a
single letter, as a phone number read out in pieces does, is waited on for 0.6 s more than the
pause, whatever it sounds like.

### Devtools

A panel for development: each turn as it happens (what was heard, the agent's steps, the reply
and whether it was cut short), a waterfall of where its time went, the median and p95, and
every event. Copy or save the conversation as JSON for a bug report, and open one back.

```ts
if (import.meta.env.DEV) {
  const { mountDevtools } = await import("@heyanurai/voice/devtools");
  mountDevtools(conversation);
}
```

![The devtools panel over an app: five turns, one opened to its waterfall](docs/devtools.png)

Options: `open` (open, or closed to its pill; the last choice on the page by default),
`position` (`"bottom-right"` or `"bottom-left"`) and `container` (an element; the page's body by
default). It gives back `{ unmount, toJSON }`. Its styles stay inside it (a shadow DOM), and it
reads only what the conversation gives: mounted late, earlier turns come from `messages`,
without their waterfall. A saved file holds what was said and the agent's steps: read it before
putting it on a public issue.

For an agent driving the page (Claude in Chrome, Playwright): the panel is in a shadow DOM, so
the page's text leaves it out, but `JSON.stringify(document.querySelector("voice-devtools"))`
gives what it shows, as Copy does. Each turn's time is also logged to the console as
`[voice] turn …`.

## The engine

`defaultEngine()` is the engine with the models this package picks: Moonshine hears as you
talk, Parakeet hears the turn, Phonon speaks, Silero tells a voice from noise and Smart Turn
ends turns, with the others offered as choices. Use it rather than listing parts, so each
improvement to the picks comes with a version bump. An app it's packaged into passes what it
ships:

```ts
const engine = defaultEngine({
  app: "my-app", // so switching voice off here leaves another app's models alone
  runtime: onnxRuntimePath, // the ONNX runtime the app bundles
  hear: "apple", // Apple speech on macOS 26 and later, Moonshine elsewhere; "moonshine" by default
  appleProgram: appleHearPath, // a built Apple speech helper, where Xcode's tools aren't
  cloud: false, // never offer Deepgram, OpenAI, ElevenLabs or Cartesia, even with their keys set
});
```

Or name every part yourself:

```ts
import {
  VoiceEngine,
  moonshine,
  parakeet,
  phonon,
  silero,
  smartTurn,
  serveStdio,
} from "@heyanurai/voice/node";

const engine = new VoiceEngine({
  hear: moonshine(),
  hearTurn: parakeet(), // surer, for the turn that is acted on; optional
  speak: phonon(),
  detect: silero(), // optional: loudness decides without it
  endTurn: smartTurn(), // optional: a pause's length decides without it
});
await engine.setOn(true); // fetches the models it doesn't have yet, behind the app

serveStdio(engine); // or answer your page's calls with engineCalls(() => engine)
```

The engine fetches the models itself, from their makers, each checked against its published hash; you never download anything by hand. They are kept in `defaultVoiceDir()`, this computer's own place for app data, shared by every app using this package (pass `dir` to keep them elsewhere). The parts load `onnxruntime-node`, installed beside this package (pass another runtime's name or path to the part). `setOn(false)` stops a fetch and removes what the models fetched, and only that (each part's
own `remove()`), once no other app has voice on; `close()` lets go of loaded models and helpers
and keeps the files. `status()` gives `{ on, progress, parts, errors }`: each role's state, how
far a download has come, and why a part isn't ready.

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
`choose(role, name)` and `voices()`. Where several pages talk to one engine at once, each gives its
microphone a name of its own, so their sound isn't mixed:
`remoteEngine(call, { microphone: crypto.randomUUID() })`.

### Parts

Each model is a part with one shape, so any of them can be swapped for another: a
`HearingPart` (sound in, words out), a `SpeakingPart` (words in, sound out) or a
`DetectingPart` (whether sound is a voice) or an `EndingPart` (whether a turn is over, by its
sound). Each says how it gets ready
(`ready({ dir, fetching, signal })`) and does its one job. For a picker it may also give a
`label`, `about`, `licence`, `has()` (whether its files are here) and, to speak, `voices`; and
`remove()` and `close()`, so switching off removes its files and lets go of what it holds.

| Part            | Model                        | Size   | Licence    |
| --------------- | ---------------------------- | ------ | ---------- |
| `appleSpeech()` | macOS 26's SpeechTranscriber | none   | macOS      |
| `moonshine()`   | Moonshine base               | 63 MB  | MIT        |
| `parakeet()`    | NVIDIA Parakeet TDT 0.6B v3  | 670 MB | CC-BY-4.0  |
| `phonon()`      | Phonon 31M, through `ptts`   | 81 MB  | Apache 2.0 |
| `silero()`      | Silero VAD                   | 2 MB   | MIT        |
| `smartTurn()`   | Pipecat's Smart Turn v3.2    | 9 MB   | BSD-2      |

The models are fetched from their makers at first use, never bundled. `appleSpeech()` builds its small helper from
`@heyanurai/voice/apple-hear.swift` the first time it gets ready, with Xcode's command line
tools; give it a built one with `appleSpeech({ program })`. The ONNX models take
`{ runtime }`, another ONNX runtime's name or path. `firstOf([appleSpeech(), moonshine()])`
hears with the first that gets ready here, and never fetches the others.

`phonon({ voices: [{ name: "Me", file: "voices/me.safetensors" }] })` speaks in voices of your own,
as many as you give, still on this computer. They come first in the picker, ahead of its 25. One
whose file is missing or broken says so (`error` in `engine.voices()`) and never speaks as
another voice; the rest still work.
[How to make the file](docs/recipes.md#speak-in-your-own-voice).

Phonon stays loaded while voice is on, so a sentence's first sound comes in about 25 ms (it was
0.1 to 0.2 s) and the rest plays as it is made. That holds about 350 MB of memory until `close()`.
On a computer too slow for it, each sentence is made whole first, as before.

### Services, with your key

Hearing and speaking can also be done by a service, with your own key. What is heard or said
then goes to it, so these are never chosen for you: set a key and they're offered beside the
local models, on the page and in `choices`. They use plain HTTP, with no SDK to install.

| Part                 | Service                       | Key                  |
| -------------------- | ----------------------------- | -------------------- |
| `deepgramHearing()`  | Deepgram Nova-3               | `DEEPGRAM_API_KEY`   |
| `openaiHearing()`    | OpenAI GPT-4o mini Transcribe | `OPENAI_API_KEY`     |
| `cartesiaHearing()`  | Cartesia Ink Whisper, English | `CARTESIA_API_KEY`   |
| `elevenLabsSpeech()` | ElevenLabs Flash v2.5         | `ELEVENLABS_API_KEY` |
| `cartesiaSpeech()`   | Cartesia Sonic 3.6            | `CARTESIA_API_KEY`   |
| `openaiSpeech()`     | OpenAI GPT-4o mini TTS        | `OPENAI_API_KEY`     |

Each takes `{ apiKey, model }`. A hearing service suits `hearTurn`, the turn that is acted
on: as `hear` it is asked again and again while you talk, for the captions. ElevenLabs offers
your account's voices; Cartesia offers yours and a hundred of its English ones, and takes any
other by its id. A key it refuses shows on the page, and the local part is used until it's
fixed. `node scripts/cloud-check.mjs` tries each one whose key is set, timed.

```ts
const engine = new VoiceEngine({
  hear: moonshine(),
  hearTurn: deepgramHearing(),
  speak: elevenLabsSpeech({ model: "eleven_turbo_v2_5" }),
});
```

## Testing a voice flow

`@heyanurai/voice/testing` plays recorded speech into a real `Conversation`, in real time,
through the engine's real hearing and turn-taking, so a test can check what was heard, what the
agent was asked, what was said back, and whether talking over a reply stopped it. It runs in a
browser test (vitest's browser mode, Playwright), as the conversation needs a page's audio.

```ts
import { TestConversation } from "@heyanurai/voice/testing";

const call = await TestConversation.start({ engine, agent }); // Conversation's own options
const turn = await call.say("/fixtures/what-are-the-risks-here.wav"); // waits for the reply
expect(turn?.heard).toMatch(/risks/i);
expect(turn?.asked).toBe(true); // a command or a shortcut isn't asked
expect(turn?.said[0]).toMatch(/two risks/i);

const reply = call.say("/fixtures/tell-me-about-the-launch.wav");
await call.next("speaking");
await call.play("/fixtures/stop.wav", { delay: 300 }); // talk over it
expect((await reply)?.interrupted).toBe(true);
await call.stop();
```

`say()` gives the turn (`heard`, `command`, `asked`, `steps`, `said`, `interrupted`,
`error`, and its timings in `numbers`), or `null` when nothing was heard; `call.timeline` has
every event as the conversation gave it, with `sinceStartMs`. The page's microphone is replaced while it runs.

The engine runs in Node. In vitest, give its calls to the page as browser commands:

```ts
// vitest.config.ts
import {
  VoiceEngine,
  moonshine,
  parakeet,
  phonon,
  silero,
  voiceCommands,
} from "@heyanurai/voice/node";

const engine = new VoiceEngine({
  hear: moonshine(),
  hearTurn: parakeet(),
  speak: phonon(),
  detect: silero(),
  app: "tests",
});
export default defineConfig({ test: { browser: { commands: voiceCommands(engine) /* … */ } } });

// in the test
import { remoteEngine } from "@heyanurai/voice";
import { commands } from "vitest/browser";
const engine = remoteEngine((name, args) => commands.voice(name, args));
```

In Playwright, `page.exposeFunction("voice", (name, args) => engineCalls(() => engine)[name](args))`
does the same. Make the recordings from lines, one WAV each, a "…" in a line being a pause the
voice carries on after:

```sh
npx voice wavs lines.txt --out fixtures                 # Phonon, on this computer
npx voice wavs lines.txt --out fixtures --elevenlabs <voice id>   # with ELEVENLABS_API_KEY
```

`makeWavs({ lines, out, by })` in `@heyanurai/voice/node` does it from code.

## License and credits

Apache 2.0. The models are their makers' and keep their licences (see [Parts](#parts)): NVIDIA's
Parakeet TDT (CC-BY-4.0), Moonshine (MIT), Silero VAD (MIT), Pipecat's Smart Turn (BSD-2), and Phonon with its runner `ptts`,
from gradium-ai (Apache 2.0). Made by [Anur](https://heyanur.ai); the logo is Anur's sphere,
speaking (`scripts/logo.mjs`). To work on it, see [CONTRIBUTING.md](CONTRIBUTING.md); what
changed in each release is in [CHANGELOG.md](CHANGELOG.md), and security issues are reported as
[SECURITY.md](SECURITY.md) says.
