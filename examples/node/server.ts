import { serve } from "@heyanurai/voice/node";
import type { Agent } from "@heyanurai/voice";

// Claude, streamed over plain fetch: no SDK needed.
const claude: Agent = async function* (_line, { signal, messages }) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-haiku-5-5",
      max_tokens: 400,
      stream: true,
      output_config: { effort: "low" }, // a quick first word matters more in a voice reply
      system: "You are talked to by voice. Answer in one or two short spoken sentences.",
      // The conversation so far: a reply cut short was heard only up to `settled`.
      messages: messages
        .filter((m) => !m.error && m.text.trim())
        .map((m) => ({
          role: m.role === "agent" ? "assistant" : "user",
          content: m.text.slice(0, m.settled),
        })),
    }),
    signal, // talked over: the request stops
  });
  if (!res.ok || !res.body) throw new Error(`Claude answered ${res.status}: ${await res.text()}`);

  // Server-sent events: each `data:` line is one JSON event; text comes in text_delta.
  let rest = "";
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    rest += chunk;
    let at;
    while ((at = rest.indexOf("\n")) >= 0) {
      const line = rest.slice(0, at).trim();
      rest = rest.slice(at + 1);
      if (!line.startsWith("data:")) continue;
      const event = JSON.parse(line.slice(5));
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        yield event.delta.text; // said as it comes: the first sentence before the rest exists
      }
      if (event.type === "error") throw new Error(event.error.message);
    }
  }
};

// With no key, serve's own Echo answers: it says back what it heard.
const server = await serve(process.env.ANTHROPIC_API_KEY ? { agent: claude } : {});
console.log(`Talk at ${server.url}`);

process.on("SIGINT", async () => {
  await server.close(); // lets go of the models; their files stay for the next run
  process.exit(0);
});
