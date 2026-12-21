---
name: add-voice
description: Add voice conversations to the user's TypeScript or JavaScript app with @heyanurai/voice, so people can talk to its LLM or agent and hear it answer. Use when asked to add voice, speech, talking, a voice mode, a voice assistant or a voice agent to an app (Node, a web app with a Node backend, Next.js, Electron).
argument-hint: "[what voice should do]"
---

# Add voice with @heyanurai/voice

Do the whole integration: pick the shape, install, wire the app's own agent, check it runs.
The reference is `docs/add-voice.md` (the short path) and `docs/recipes.md` (whole examples:
Claude, OpenAI, Ollama, AI SDK, React, Next.js, troubleshooting) in
`node_modules/@heyanurai/voice/`, or at https://github.com/HeyAnurAI/voice/blob/main/docs/ when
the installed version lacks one. Read both after installing and copy from them; don't invent
API.

## 1. Look at the app

Find the package manager (lockfile), the Node version (22 or newer is required), how it runs
and builds (`package.json` scripts), its server (Express, Fastify, Hono, Next.js route handlers,
none) and where it already calls an LLM or agent. Then pick one shape:

- **Node app or script, no page of its own:** `serve()` from `@heyanurai/voice/node`. It serves
  a talk page, the engine and the agent.
- **Web app with a Node backend** (including Next.js): one POST route `/voice/:call` backed by
  `engineCalls()`, and `Conversation` + `remoteEngine` in the page. Next.js: the route handler
  in recipes.md (`runtime = "nodejs"`, the engine made on the first call, not on import, since
  `next build` imports the route), `@heyanurai/voice` in `serverExternalPackages`, and a server
  snapshot as `useSyncExternalStore`'s third argument; `examples/nextjs` in the repo is the whole app.
- **Electron:** the engine in main, `engineCalls()` over `ipcMain.handle`, exposed by preload,
  `remoteEngine` in the renderer.
- **A page with no Node backend:** add a small Node server for the engine (the second shape),
  and proxy `/voice` to it from the dev server (Vite: `server.proxy`). Say so to the user.

If the app has no LLM or agent yet, ask which to use (recipes.md has Claude, OpenAI, Ollama,
the AI SDK).

## 2. Install

```sh
npm install @heyanurai/voice onnxruntime-node --ignore-scripts
```

Same with the app's own manager (`pnpm add … --ignore-scripts`, `yarn add …`, `bun add …`), in
the package that runs on Node. A frontend in its own package also needs `@heyanurai/voice`.

## 3. Wire it

- Copy the shape from add-voice.md. The agent is the app's existing LLM call, streamed:
  `async function* (line, { signal, messages })` yielding text as it arrives, passing `signal`
  to the request, and mapping history with `role: m.role === "agent" ? "assistant" : "user"`,
  `content: m.text.slice(0, m.settled)`. Keep the app's model, system prompt and tools; add
  "answer in short spoken sentences" to the prompt.
- If the LLM call needs a key, it stays on the server: use `remoteAgent("/api/agent")` in the
  page and an NDJSON route on the server (recipes.md, "The agent on your server").
- The engine route takes sound as base64 in JSON: raise the body limit
  (`express.json({ limit: "16mb" })`, as `serve()` allows; Fastify `bodyLimit`) or long turns
  fail with 413.
- Put the route behind the app's existing auth, like its other routes.
- Create one engine for the process, `defaultEngine()`, and call `await engine.setOn(true)` at
  startup. Close it with `engine.close()` on shutdown.
- Page UI: a Talk/Stop button (`start()` must follow a click) and the caption and messages from
  `conversation.get()`. Match the app's framework and styling; React is in recipes.md.

## 4. Check it

1. Typecheck and build with the app's own scripts.
2. Start the server and call the engine route. It answers JSON with `on`, `progress` and
   `parts`; `set` answers 404:

   ```sh
   curl -s -X POST localhost:<port>/voice/status -H 'content-type: application/json' -d '{}'
   curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:<port>/voice/set -d '{}'
   ```

3. `serve()` apps: the printed URL opens the talk page.
4. Tell the user how to try it, and that the first run fetches the speech models (about 820 MB,
   or 153 MB with `defaultEngine({ setup: "smaller" })`) into one folder shared by every app;
   `parts` read `ready` when they're in.

## Never

- Load the models in the browser or the Edge runtime: the engine runs in Node or Electron main.
- Expose the engine's `set` call to a page (route or IPC): it can switch voice off, which
  removes the models' files.
- Call `engine.setOn(false)` on shutdown: use `engine.close()` (`server.close()` for `serve()`).
- Collect the whole reply before returning it when the LLM streams: pass the stream through.
- Serve the page over plain http on another host: the mic needs `https://` or `localhost`.
