# Voice in a Node script

One file, [`server.ts`](server.ts): `serve()` from `@heyanurai/voice/node` gives a talk page, the
speech models and your agent on `127.0.0.1:4400`. The agent says back what it heard (Echo) until
you give it a key; with `ANTHROPIC_API_KEY` set, Claude answers, streamed over plain `fetch` so
the first sentence is said before the rest is written.

## Run it

```sh
npm install --ignore-scripts
npm start
```

Open the address it prints (it carries this run's key) and press Talk. Node 22.18 or newer, which
runs TypeScript as is.

```sh
ANTHROPIC_API_KEY=sk-ant-... npm start
```

The first run fetches the speech models (about 820 MB) into one folder every app using the
package shares, and the page shows how far along it is. `--ignore-scripts` skips
onnxruntime-node's install script, which only fetches GPU libraries voice doesn't use.

## Read first

[`server.ts`](server.ts). Swap the `claude` agent for any function that takes the line and the
conversation so far and yields text: [Recipes](../../docs/recipes.md) has OpenAI, Ollama and the
Vercel AI SDK.
