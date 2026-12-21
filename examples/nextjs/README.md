# Voice in a Next.js app

A Next.js (App Router) app where the speech models run in a route handler and the conversation
runs in the page.

- [`app/voice/[call]/route.ts`](app/voice/[call]/route.ts): every engine call as
  `POST /voice/<call>`, from `engineCalls()`. It refuses `set`, which could switch voice off and
  remove the models' files.
- [`app/page.tsx`](app/page.tsx): `Conversation` with `remoteEngine`, and a Talk button, the
  phase and caption, and the messages. The agent says back what it heard.
- [`next.config.ts`](next.config.ts): `@heyanurai/voice` in `serverExternalPackages`, so Node
  loads it as published; bundled, the build fails on onnxruntime-node's native addon.

## Run it

```sh
npm install --ignore-scripts
npm run dev
```

Open http://localhost:3000 and press Talk. The first call starts fetching the speech models
(about 820 MB) into one folder every app using the package shares; until they're here, the page
waits. `npm run build && npm start` for a production build.

## Read first

[`app/voice/[call]/route.ts`](app/voice/[call]/route.ts), then [`app/page.tsx`](app/page.tsx).
To answer with an LLM, give the page's `agent` a stream of text, or `remoteAgent("/api/agent")`
with a route that keeps the key on the server: see [Recipes](../../docs/recipes.md).

Anyone who can reach `/voice/*` can use the engine: protect it as you would any other route
before you deploy.
