# Contributing

```sh
pnpm install
pnpm dev           # the talk page, rebuilt and restarted when src changes; takes the CLI's options
pnpm test          # builds, type-checks, and runs the rules, the engine and the server
pnpm test:browser  # conversations in headless Chromium with a fake microphone
pnpm test:e2e      # builds the package and talks to its console
pnpm lint          # builds, then ESLint with type information over src, test and scripts
pnpm eval          # recorded speech through the turn-taking, beside the baseline (local)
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
