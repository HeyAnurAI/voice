# Add Voice

A Claude Code plugin that adds voice conversations to your TypeScript app with
[@heyanurai/voice](https://github.com/HeyAnurAI/voice): people talk to your LLM or agent and hear
it answer. The speech models run on the user's computer; your agent answers.

## Install

```
/plugin marketplace add HeyAnurAI/voice
/plugin install add-voice@heyanurai
```

## Use

Ask Claude Code to add voice to your app, or run `/add-voice:add-voice`. It:

1. Picks the shape that fits: a Node app gets `serve()`; a web app with a Node backend (Next.js
   too) gets one engine route and a `Conversation` in the page; Electron gets the engine in the
   main process over IPC.
2. Installs `@heyanurai/voice onnxruntime-node --ignore-scripts`.
3. Wires your app's existing LLM or agent in as the streaming agent, keeping keys on the server.
4. Builds the app and checks the engine route answers.

The first run fetches the speech models (about 820 MB, or 153 MB with the smaller setup) into
one folder shared by every app. Node 22 or newer; macOS or Windows (on Linux it hears but doesn't
speak yet).

## More

- [Adding voice to an app](https://github.com/HeyAnurAI/voice/blob/main/docs/add-voice.md)
- [Recipes](https://github.com/HeyAnurAI/voice/blob/main/docs/recipes.md)
- License: Apache-2.0
