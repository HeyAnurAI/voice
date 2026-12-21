"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { Conversation, remoteEngine } from "@heyanurai/voice";

// The engine is the route in app/voice/[call]/route.ts.
const engine = remoteEngine(async (name, args) => {
  const res = await fetch(`/voice/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  return res.json();
});

export default function Page() {
  const conversation = useMemo(
    () =>
      new Conversation({
        engine,
        // Says back what it heard. Give it an LLM's stream, or remoteAgent("/api/agent")
        // to keep its key on the server.
        agent: (line) => `You said: ${line}`,
      }),
    [],
  );
  // The third argument is for the server's render, before the page runs.
  const state = useSyncExternalStore(conversation.subscribe, conversation.get, conversation.get);
  useEffect(() => () => conversation.stop(), [conversation]); // closes the mic on leaving

  return (
    <main>
      <button onClick={() => (state.on ? conversation.stop() : void conversation.start())}>
        {state.on ? "Stop" : "Talk"}
      </button>
      <p>
        {state.on ? state.phase : "off"}
        {state.caption ? `: ${state.caption}` : ""}
      </p>
      <ul>
        {state.messages.map((m) => (
          <li key={m.id}>
            <b>{m.role === "user" ? "You" : "Agent"}:</b> {m.text}
            {m.interrupted ? " (cut short)" : ""}
          </li>
        ))}
      </ul>
    </main>
  );
}
