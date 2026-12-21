// No bundler: the window imports the package's page code from node_modules as it is.
import { Conversation, remoteEngine } from "./node_modules/@heyanurai/voice/dist/index.js";

const conversation = new Conversation({
  engine: remoteEngine((name, args) => window.api.voice(name, args)), // through preload.cjs
  agent: (line) => `You said: ${line}`, // says back what it heard: give it your LLM's stream
});

const talk = document.querySelector("#talk");
const phase = document.querySelector("#phase");
const messages = document.querySelector("#messages");

talk.onclick = () => (conversation.get().on ? conversation.stop() : void conversation.start());

conversation.subscribe(() => {
  const state = conversation.get();
  talk.textContent = state.on ? "Stop" : "Talk";
  phase.textContent =
    (state.on ? state.phase : "off") + (state.caption ? `: ${state.caption}` : "");
  messages.replaceChildren(
    ...state.messages.map((m) => {
      const li = document.createElement("li");
      li.textContent = `${m.role === "user" ? "You" : "Agent"}: ${m.text}${m.interrupted ? " (cut short)" : ""}`;
      return li;
    }),
  );
});
