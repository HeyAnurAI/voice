# Voice in an Electron app

The speech models run in Electron's main process; the conversation runs in the window and
reaches them over IPC.

- [`main.js`](main.js): `defaultEngine()` and `engineCalls()`, answered with
  `ipcMain.handle("voice", …)`. It refuses `set`, which could switch voice off and remove the
  models' files.
- [`preload.cjs`](preload.cjs): gives the window `window.api.voice(name, args)`, and nothing else.
- [`renderer.js`](renderer.js): `Conversation` with `remoteEngine` over that bridge, and a Talk
  button, the phase and caption, and the messages. The agent says back what it heard.

No bundler: the window imports the package's page code straight from `node_modules`.

## Run it

```sh
npm install --ignore-scripts
npm start
```

The first start fetches Electron itself, and the speech models (about 820 MB) into one folder
every app using the package shares. Press Talk once they're here.

## Read first

[`main.js`](main.js), then [`renderer.js`](renderer.js). To answer with an LLM, give the
window's `agent` a stream of text, or keep the key in the main process and stream the reply
over IPC: see [Recipes](../../docs/recipes.md).
