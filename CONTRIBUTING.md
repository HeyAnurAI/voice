# Contributing

```sh
pnpm install
pnpm dev           # the talk page, rebuilt and restarted when src changes; takes the CLI's options
pnpm test          # builds, type-checks, and runs the rules, the engine and the server
pnpm test:browser  # conversations in headless Chromium with a fake microphone
pnpm test:e2e      # builds the package and talks to its console
pnpm lint          # builds, then ESLint with type information over src, test and scripts
pnpm eval          # recorded speech through the turn-taking, beside the baseline (local)
pnpm eval:real     # 2,288 turns of real people through it, beside their baseline (local, an hour)
```

The first browser test run needs Playwright's Chromium: `npx playwright install chromium`.
The testing kit's own tests on the real models run where Moonshine and Silero are already in
the models folder (`VOICE_DIR`, or the shared one); without them they are skipped, as in CI.
`test/fixtures/speech` was made with `voice wavs` from `test/fixtures/lines.txt`.

## Evals

Before and after changing a model, its pinned hash, or a turn-taking rule, run `pnpm eval`. It
plays the recordings in `evals/recordings` through the rule the conversation has now, with the
real models (`VOICE_DIR`, or the shared folder), and prints each number beside
`evals/baseline.json`:

- how soon a turn ends after the last word, and how often it is waited on over 2 s;
- how many lines with a pause mid-thought are cut off at the pause, by where the pause falls;
- which phrases said over a reply stop it ("wait, go back") or wrongly do ("mm-hm", "I see");
- how many short lines ("no", "stop") go unnoticed after a long quiet, as recorded and by phone.

`pnpm eval --save` keeps the numbers as the new baseline: do it in the change that moves them,
and say why in its description. The recordings are ElevenLabs' stock voices (Sarah, George,
Charlie, Lily), made with `voice wavs`; each folder's `set.json` says what each clip is and
what should happen. The replay (`scripts/turn-bench.ts`) runs the conversation's own
turn-taking, `src/turn-taking.ts`: change a rule there, and `pnpm eval` measures it. For how
quickly it answers end to end, with an agent, see `scripts/latency` (it needs Ollama).

### Real speech

The recordings above are synthetic voices with pauses put in by hand, and real people pause
differently: they read out numbers in pieces, trail off, and start again within a third of a
second. `pnpm eval:real` replays the rule on 2,288 recorded turns of real people, the English
validation turns of [eot-bench](https://huggingface.co/datasets/livekit/eot-bench-data)
(CC BY 4.0), where each pause and each true end is labelled. Fetch them once, 591 MB, into the
models folder:

```sh
node scripts/real-speech/fetch.ts
```

It prints, beside `evals/real-speech/baseline.json`: how many whole turns are cut off before the
person has finished, for each kind of speaker; how long after the true end the others are
answered; and how many pauses mid-turn ended it, by the word before the pause. No model judges
any of it: the labels are the dataset's, and the word classes are fixed lists
(`scripts/real-speech/score.ts`).

- **It repeats exactly.** Each model is given a fixed time to answer
  (`evals/real-speech/timings.json`), where `pnpm eval` times them by the clock. That matters: a
  rule that ends a turn the moment an answer comes cuts fewer people off on a busy machine.
  `--clock` times them by the clock here too.
- **It takes most of an hour** in four processes, longer with other rules beside it.
  `--limit 200` is a quick look, and `--out <file>` keeps each turn, so a run that was stopped
  goes on, and a run of one half leaves the other half's turns in the file.
- **Try a rule before changing one.** `--rules <file>` replays other waits beside the current
  rule and sets each against it, turn by turn. `--half tune` and `--half test` split the turns in
  two by their ids: fit a wait on "tune", then read its numbers off "test", once. The numbers of
  the half a rule was fitted to flatter it.

- **Other languages, as turns no wait was fitted on.** `node scripts/real-speech/fetch.ts --lang de`
  fetches another language's 400 turns (de, es, fr, it, nl or pt, about 110 MB each), and
  `pnpm eval:real --lang de` replays them. The baseline is of the English turns only.
- **Another framework's defaults.** A rule in a `--rules` file can leave the word rules out
  (`"words": false`) and ask the engine later (`"askMs": 200`), to rebuild a rule such as
  Pipecat's defaults beside this one. It is that rule inside this replay, not that framework.

`pnpm eval:real --save` keeps the numbers as the new baseline, in the change that moves them.

### What a listener hears

The library times a turn by its own events. `node scripts/latency/heard.ts` times the same
turns from outside: 72 of the eot-bench turns (`evals/heard/lines.json`) are played into a
loopback sound device, the talk page in a real Chrome listens and answers on that device, and a
recorder keeps what the device carried. The agent answers at once, so no language model is in
the figure. It prints how long after the person's last sound the reply was heard, beside the
`ms` of each turn's own `turn` event.

- **It needs** macOS, ffmpeg, Chrome, the [BlackHole](https://existential.audio/blackhole/) 2ch
  device, the eot-bench turns and `pnpm build`. It takes about 15 minutes and makes no sound.
- **Where a voice ends decides the answer.** The figure to quote takes the person's last sound
  and the reply's first by one rule on the one recording (`scripts/latency/heard-measure.ts`);
  two other ends are printed beside it, the dataset's own mark among them, which sits about a
  tenth of a second later.
- **Beside `scripts/latency`'s own test.** `OLLAMA_MODEL=none` runs that test with the same
  agent and no Ollama, and `--kit latency.json` sets the two side by side, line by line.
- **It is one machine and a loopback device**: a loudspeaker and a microphone add their own
  delay, which it leaves out.

### Talking over a reply, real voices

`pnpm eval` checks the phrases said over a reply in synthetic voices. `node scripts/talk-over.ts`
does it with what 22 people said over one another in six meetings of the
[AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/corpus/) (CC BY 4.0): each clip is heard
as the turn is heard and put to `interrupts`, beside `evals/talk-over/baseline.json`. Fetch the
meetings once, 850 MB, into the models folder:

```sh
node scripts/talk-over/fetch.ts
```

- **A backchannel should leave the reply going.** These are the corpus's own label ("yeah",
  "mm-hmm", "okay").
- **An interruption should stop it.** The corpus labels none, so these are chosen by timing
  (`scripts/talk-over/ami.ts`) and nobody listened to them: agreement said at length is among
  them. Read their share as a floor.
- **Each share is given twice**, as heard and by the corpus's transcript: the difference is the
  hearing's, the rest the rule's.
- **It is speech between people, each clip heard alone.** A live reply's own sound in the
  microphone is not in it.

`node scripts/talk-over.ts --save` keeps the numbers as the new baseline.

The public interface rarely changes: give a function an options object rather than another
argument, add an option rather than change one, and `set…(value)` rather than a toggle.

## Releasing

Versions follow [semantic versioning](https://semver.org). From a clean `main` that's up to
date, say which kind of release it is:

```sh
pnpm release patch   # fixes only
pnpm release minor   # something new; before 1.0, also anything that breaks
pnpm release major   # anything that breaks, from 1.0
```

It works out the next version, runs every test, turns `CHANGELOG.md`'s Unreleased section into
that version's, commits "Release x.y.z", and pushes the commit and its tag `vx.y.z`. The tag's
workflow (`.github/workflows/release.yml`) tests it again, publishes it to npm with provenance
through npm's trusted publishing (no token anywhere), and makes its GitHub Release from the
changelog.

Each pull request that people using the library will notice adds a line under Unreleased in
`CHANGELOG.md`. Before 1.0, a minor release may break what came before, as semver allows; say
what breaks there. From 1.0, breaking anything means a major release.

## Checks

Every pull request runs all three test suites on macOS, Linux and Windows (`ci.yml`), and
`main` takes changes only through pull requests whose checks pass.

## Reporting

Bugs and ideas go in [issues](https://github.com/HeyAnurAI/voice/issues); security issues are
reported privately (see [SECURITY.md](SECURITY.md)).
