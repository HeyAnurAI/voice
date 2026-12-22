# Examples

Apps to run and copy, one for each shape of app. Each depends on `@heyanurai/voice` from npm, so
a folder works on its own anywhere: `npm install --ignore-scripts`, then its README.

- [`node`](node): a Node script. `serve()` gives the talk page, the models and the agent; Echo
  answers, or Claude with `ANTHROPIC_API_KEY`.
- [`nextjs`](nextjs): a Next.js app. One route handler is the engine (`engineCalls()`); the
  page runs `Conversation`.
- [`electron`](electron): an Electron app. The engine runs in the main process, the window
  reaches it over IPC.
- [`twilio`](twilio): a phone number. Twilio sends each call to a Node server, which answers it.

[Adding voice to an app](../docs/add-voice.md) explains each shape; [Recipes](../docs/recipes.md)
has other agents (OpenAI, Ollama, the Vercel AI SDK) and features.
