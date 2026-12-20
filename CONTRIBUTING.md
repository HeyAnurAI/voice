# Contributing

```sh
pnpm install
pnpm test          # builds, type-checks, and runs the rules, the engine and the server
pnpm test:browser  # conversations in headless Chromium with a fake microphone
pnpm test:e2e      # builds the package and talks to its console
```

The first browser test run needs Playwright's Chromium: `npx playwright install chromium`.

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

It works out the next version, runs every test, commits "Release x.y.z", publishes to npm, and
pushes the commit and its tag `vx.y.z`. If publishing fails, the commit is undone and nothing is
pushed. It needs `npm login` as a member of the `heyanurai` organization; npm asks for a
browser approval each time.

Before 1.0, a minor release may break what came before, as semver allows; say what breaks in
its release notes. From 1.0, breaking anything means a major release.
