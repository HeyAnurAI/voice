# Changelog

What changed in each release. The project follows [semantic versioning](https://semver.org);
before 1.0, a minor release may change the interface, and says how here.

## Unreleased

## 1.6.1 (2027-01-02)

### Changed

- `@huggingface/tokenizers`, which turns what Moonshine hears into text, goes from 0.2.0 to 0.3.0.
  Nothing changes in how the library is used.

## 1.6.0 (2027-01-01)

### Changed

- A turn that sounds finished is answered 0.3 s after the sound drops, not the moment its words
  are heard: somebody who went on within that third of a second was cut off. A line that ends on
  a number or a single letter, as a phone number or a spelled name read out in pieces does, is
  waited on for 0.6 s more than the pause (`pauseMs`), whatever it sounds like; in English only.
  On 876 recorded turns of real people (eot-bench's English validation set), 98 were cut off
  before their end where 132 were, and the wait after the last word rose from 0.72 s to 0.88 s on
  average. A turn that ends on a number now waits about 1.5 s.

## 1.5.1 (2026-12-27)

### Added

- A recipe for Claude Code, Codex, Kiro and other agents on the computer as the agent, with
  `@heyanurai/agents`.

### Changed

- A short, whole answer in English ("No.", "Not yet.") ends at the usual pause (`pauseMs`), 0.8 s,
  where Smart Turn takes it for very unfinished: it was waited on for 2.6 s. Somebody who goes on
  after a longer pause than that ("No. … Well, maybe") is now answered first.

## 1.5.0 (2026-12-26)

### Added

- Speak in voices of your own: `phonon({ voices: [{ name, file }] })` takes Phonon voice files, made
  from recordings, and offers them first in the picker. One whose file is missing or broken has an
  `error` in `engine.voices()`, and never speaks as another voice. See "Speak in your own voice" in
  the recipes.
- A sentence is said while it is still being made: `Engine.speakStream` and
  `ConversationAudio.clipStream`, both optional, and `stream` for a `SpeakingPart` and
  `VoiceEngine.speak`. `remoteEngine` and `localEngine` have it. The `speak` call takes `stream`
  and `more`, and answers with `more`: an app that checks its calls' arguments or answers must let
  these through. One that drops `stream` works as before.

### Changed

- Phonon stays loaded while voice is on, so a sentence starts about 0.1 to 0.2 s sooner. It
  fetches 7 MB more and holds about 350 MB of memory; `close()` lets go of it.
- A long first sentence is started before it is written: at a comma after two words ("I'm sorry,"),
  or before "because", "but", "since" or "so" after eight. The rest follows after a short breath.

### Fixed

- Words no longer run together after a reply's first sentence or clause when the agent's text comes
  in pieces that end in a space ("Theemail").

## 1.4.0 (2026-12-22)

### Added

- Phone calls through Twilio (`twilioCalls` from `@heyanurai/voice/node`): each call is a
  conversation of its own, greeted, answered and hung up. `examples/twilio` is a whole server. New:
  tried against a stand-in for Twilio, not yet on a real phone line.
- Several conversations share one engine: each `localEngine(engine)` follows its own person, and
  so does each page given a name (`remoteEngine(call, { microphone })`). `npx voice` does it for
  each tab. `VoiceEngine.microphone()` is the same for your own calls.
- Cartesia hears and speaks, with your key (`cartesiaHearing`, `cartesiaSpeech`): offered when
  `CARTESIA_API_KEY` is set, and never chosen by itself.
- A conversation runs in Node, on sound from anywhere (`audio`, with `StreamAudio` and
  `localEngine` from `@heyanurai/voice/node`): samples in, speech out in real time.
- Phonon speaks on Linux, x64 and ARM64: with glibc 2.35 or newer (Ubuntu 22.04, Debian 12), and
  AVX2 on x64. Elsewhere on Linux, eSpeak NG still speaks. A voice picked before stays: choose
  Phonon on the page, or run `npx voice --setup recommended`.

### Fixed

- A short word after a long quiet, or with music on, is noticed: "no" or "stop" could go unheard,
  most of all at a phone's quality. The voice detector's memory is cleared while nobody speaks.

## 1.3.2 (2026-12-21)

### Fixed

- A run's log, which holds what was said, can be read only by the person who ran it. In a
  temporary folder shared with others, as on Linux, they could read it too.
- A reply, name or test line with a very long run of one character no longer holds up the
  conversation: each is read once.
- A conversation's id from an agent's tool is put in a command only when it is a plain name.

## 1.3.1 (2026-12-21)

### Fixed

- A question about something the reply said ("what's in the scope?") stops the reply. Words
  heard over a reply were checked against the whole reply, so a question that used its words
  counted as its echo. They are checked now only against what it said in the last few seconds,
  the only part that can still be coming back into the microphone.
- `serveStdio` answers only the engine's own calls: a line asking for `constructor` or another
  name every object has reached it, instead of "No such call."

## 1.3.0 (2026-12-21)

### Added

- `defaultEngine()` takes what a packaged app ships: `runtime` (its ONNX runtime), `app` (its
  name), `hear: "apple"` (Apple speech first on macOS 26 and later, Moonshine where it can't
  run) with `appleProgram` (a built helper), and `cloud: false` (no services, even with their
  keys set). An app no longer has to list the models to pass these, so it gets Smart Turn and
  each later change to the picks with a version bump. Moonshine stays the default for hearing.

## 1.2.1 (2026-12-21)

### Added

- Recipes, `docs/recipes.md`, shipped in the package: whole examples with Claude, OpenAI, Ollama
  and the Vercel AI SDK as the agent, React, Next.js, push to talk, your own model, and fixes for
  common problems.
- A Claude Code plugin that adds voice to your app: `/plugin marketplace add HeyAnurAI/voice`,
  then `/plugin install add-voice@heyanurai`. It picks the shape that fits the app, installs the
  package, wires the app's own LLM or agent in as the streaming agent, and checks the engine
  answers.
- Examples to run and copy, in `examples/` (not in the package): a Node script with `serve()`
  (Echo, or Claude over `fetch` with `ANTHROPIC_API_KEY`), a Next.js app (one route for the
  engine, `Conversation` in the page) and an Electron app (the engine in main, over IPC).

### Changed

- npm's homepage for the package is [heyanur.ai/voice](https://heyanur.ai/voice); the README and
  `llms.txt` link it.

### Fixed

- The Next.js recipe: `serverExternalPackages` lists `@heyanurai/voice` (onnxruntime-node alone
  still fails the build), the engine starts on the first call rather than during `next build`,
  and the React component gives `useSyncExternalStore` a server snapshot, without which
  `next build` fails.
- The add-voice plugin's skill gave the same wrong `serverExternalPackages` advice for Next.js.
- `docs/add-voice.md`'s route and IPC handler answer only the engine's own calls: a name like
  `constructor` reached JavaScript's own `Object` instead of a 404.

## 1.2.0 (2026-12-21)

### Added

- A guide for coding agents adding voice to an app, `docs/add-voice.md`, shipped in the package,
  and `llms.txt`. npm lists keywords, a homepage and where to report bugs.
- Hearing and speaking by a service, with your key: Deepgram and OpenAI hear, ElevenLabs and
  OpenAI speak (`deepgramHearing`, `openaiHearing`, `elevenLabsSpeech`, `openaiSpeech`). Each is
  offered on the page only when its key is set (`DEEPGRAM_API_KEY`, `OPENAI_API_KEY`,
  `ELEVENLABS_API_KEY`), marked "online", and never chosen by itself. No new dependencies.
- A part can say where it sends what it hears or says (`sendsTo`); the page shows it.

### Changed

- A turn that sounds finished ends sooner: its hearing starts with the question to Smart Turn,
  not after the answer. From the last word to the reply's first sound, 1.17 s became 1.09 s at
  the median and 1.82 s became 1.61 s at p90 (five voices, `scripts/latency`).

### Fixed

- A short command after a few seconds of a room's hum ("yes", "dark mode") was heard as
  nothing, and the turn was lost: hearing scales a turn to its loudness as a whole. Only the
  voice is heard now, with 150 ms either side, whichever model hears. Through the engine, 40 of
  40 short lines after 0.5–5 s of hum were heard, where most had come back empty.
- A turn heard just after the voice stopped could miss its last word: the recording hands its
  sound over every 200 ms. It is asked for all it holds before each hearing now. With 2 s of a
  room's hum before each of 40 lines, no turn was lost (5 were before).
- A turn whose first hearing came back empty, so soon after the last word, was dropped, words
  and all. It is heard again now, and such a hearing no longer ends a turn early.

## 1.1.0 (2026-12-21)

### Changed

- Codex and Gemini keep the conversation, as Claude Code does: each line goes on in it, so a
  follow-up is understood. Codex's and Gemini's replies are read from their JSON events.

### Fixed

- `npx voice` starts on the next free port (up to 4409) when 4400 is taken, instead of
  stopping; with `--port` it says that port is in use.
- `npx voice` says when it's started in a folder iCloud Drive syncs (iCloud itself, or Desktop
  and Documents kept in iCloud), where agents can fail to save their files and replies don't come.
- Every agent goes on in the conversation its tool says it kept, not only the one it was
  given, and begins a new one when that's gone (an iCloud folder can lose it) rather than
  failing with "No conversation found".

## 1.0.0 (2026-12-21)

### Fixed

- The talk console's model pickers close when clicked away from: they were rebuilt every
  second, even while open. A model getting ready says "loading", not "not ready", which now
  means it failed (and says why).
- A model picker's label keeps up once the model is ready ("Phonon 31M · loading" stayed until a
  reload): the console asks for the models until every part is ready, and changes a picker's
  words in place, even while it is in use.

### Added

- A log of each run: `serve()` writes the page's events and each line asked of the agent, with
  how long it took and how it ended (done, empty, error, stopped), as JSON lines in the
  system's temporary folder (`heyanurai-voice/logs`), and removes logs over a week old.
  `npx voice` prints where; `serve({ log: false })` keeps none. Transcripts are in it, and it
  never leaves the computer.
- A `dropped` event: a turn let go of without asking the agent, because its hearing found no
  words or only an "um", with what the captions and the hearing heard. The console shows it.

### Added

- `npx voice` opens the talk page in the browser (`--no-open` not to), shows its address on a
  line of its own, underlined and clickable where the terminal can, and says when a newer
  version is out, with the command to update (asked of npm at most once a day; never in CI, or
  with `VOICE_NO_UPDATE_CHECK`). Its lines are in colour in a terminal, and plain where piped or
  with `NO_COLOR`.

### Changed

- The testing kit's `timeline` gives each event's time since the start as `sinceStartMs`. It
  was `ms`, which hid the `ms` of a `turn`, `hearing`, `words` or `ended` event: a test reading
  `timeline` times needs `sinceStartMs` now.
- The README installs with `--ignore-scripts`: onnxruntime-node's install script only fetches
  GPU libraries on Linux that voice doesn't use, and npm warned about it.

## 0.4.0 (2026-12-21)

### Fixed

- The download's progress no longer misleads: a model that can't run on this computer (Phonon
  on Linux) says so and isn't waited on; a retry under way shows its bar; Silero and Smart
  Turn are tried again too, and a model no longer tried says so; files already here count from
  the start; Phonon's own model fetch counts toward its bar; failures keep their cause ("fetch
  failed: getaddrinfo ENOTFOUND …"). The terminal block keeps to the window's width and falls
  back to a line per step in a small one. Ctrl-C ends `npx voice`'s downloads and removes their
  half-fetched files. Model sizes are their files' real sizes.
- `Download.state` may be `"unavailable"`, and `Download.retrying` says whether a failed one is
  tried again. Code that builds an `EngineStatus` itself needs `downloads` and `dir`.
- The first-run setup question: an upgrade with models and page picks keeps them, and isn't
  asked; `--setup` given again wins over earlier picks; keys typed before the question shows
  don't answer it; it keeps to an 80-column terminal; application-mode arrows, Esc and q work.
  Where Phonon has no runner (Linux), the setups say the system voice speaks, and Lightest isn't
  offered (it would be Smaller). The system voice offers "Default" at once, says a word in
  `ready()` so one that can't speak fails there, gives up after 30 s, and reads UTF-8 on
  Windows. Choosing a part before voice is on keeps what was picked before.

### Added

- A first-run choice of setup in `npx voice`: Recommended (every model, about 834 MB),
  Smaller (no Parakeet, 164 MB: short commands are misheard more often) or Lightest (no
  Parakeet and the computer's own voice, 74 MB). Asked once in a terminal, remembered in the
  models folder; `--setup` chooses without asking; anyone with models already keeps them.
  `defaultEngine({ setup })` takes the same.
- `systemVoice()`: the computer's own voice (macOS `say`, Windows speech, eSpeak NG on Linux),
  with nothing to download. Offered in every setup; it speaks on Linux, where Phonon has no
  runner.
- The models' download, model by model: what each is for, its size and progress, how long is
  left, where the files go, and whether you can talk yet. `npx voice` redraws it in place (a
  line per step when piped); the talk console shows it as a card. `status()` gains `downloads`
  and `dir`.
- Devtools: `mountDevtools(conversation)` from `@heyanurai/voice/devtools` adds a panel that shows
  each turn as it happens, with a waterfall of where its time went, the median and p95, and every
  event, and copies, saves and opens a conversation as JSON. (#22)
- `conversation.onEvent(tell)`: told of each event, as the `onEvent` option is, by something
  added to a conversation the app already made; gives back a way to stop. (#22)

## 0.3.1 (2026-12-20)

### Fixed

- `npx voice` works again: 0.3.0 was published without its `voice` command, which npm 12
  dropped from `package.json` as written. CI now fails if npm would change what is published.

## 0.3.0 (2026-12-20)

### Added

- Smart Turn v3 (`smartTurn()`, the engine's `endTurn` role): a turn ends by how it sounds, not
  only by the pause after it. On 40 real recordings, turns close about 640 ms sooner (median
  1,070 → 430 ms), with no more cut off. `npx voice` and `defaultEngine()` use it. (#13)
- Claude Code's reply is said as it is written (`--output-format stream-json`), not once it has
  all been written: the first reply starts about 3 s sooner, later ones about 0.3 s sooner. (#10)
- `claudeCodeAgent` starts the next line's run as each answer ends, so it is ready when the line
  comes; `claudeCodeAgent({ startAhead: false })` for none waiting. (#10)
- `AgentChoice.close()`, which lets go of what an agent keeps running between lines;
  `server.close()` calls it. (#10)

### Changed

- `serve()` loads the hearing models as soon as they are ready, so the first turn isn't kept
  waiting about a second for them. (#11)
- A turn's `pauseMs` is timed from the voice's last sound, about 0.2 s earlier than before: the
  numbers grow, and turns end when they did. (#11)

### Fixed

- Parakeet's model files are fetched again on a computer that doesn't have them: the revision
  they were pinned to was removed upstream, so first runs failed with a 404. They are now pinned
  to a revision with the same files, and every pinned download is checked daily in CI. (#16)
- After talking over a reply on a stream an app made (a `MediaStreamAudioDestinationNode`), the
  whole line is heard, not only its end. (#8)

## 0.2.0 (2026-12-20)

### Added

- `serve()` and `npx voice`: a local server with a talk console. Pick the agent (Claude Code,
  Codex, Gemini or any command), its model and effort, the hearing and speaking models, the
  voice, and the microphone and speakers; see each turn's timings and events. (#1, #2)
- The logo, in the console, its tab icon and the README. (#3, #4)
- The agent is given the conversation so far (`Turn.messages`) and its id
  (`Turn.conversationId`); Claude Code keeps one session per conversation. (#7)
- An agent can say it couldn't answer (`{ kind: "error" }`), and the person hears why. (#6, #7)
- `turnTaking: { pauseMs, interruptions }` and `commands: false` options. (#7)

### Changed (breaking)

- `onEvent` replaces `onHeard`, `onIdle` and `onMeasure`; timings are camelCase. (#7)
- `status()` gives `{ on, progress, parts, errors }`, each part's state under `parts`. (#7)
- Parts take an options object: `moonshine({ runtime })`, `parakeet({ runtime })`,
  `silero({ runtime })`, `appleSpeech({ program })`. (#7)
- `firstOf([...])` replaces `preferApple(...)`. (#7)
- Fewer exports: only what an app uses. (#7)

### Fixed

- Switching voice off removes only the parts' own files, never the whole folder. (#6)
- The server takes calls only with its per-run key, from its own page. (#6)
- Text starting with "-" is spoken. (#6)
- Starting, stopping and switching the microphone at once no longer race. (#6)
- Model downloads are pinned to a revision and checked by hash. (#6)

## 0.1.0 (2026-12-20)

The first release: Anur's voice mode as a library. A `Conversation` for the browser that takes
turns, says the reply a sentence at a time while it is written, and stops when talked over;
and a Node `VoiceEngine` running Moonshine, Parakeet, Apple's speech, Phonon and Silero locally.
