/**
 * Answers a phone number: Twilio asks POST /call what to do with each call, and sends its sound to
 * the WebSocket at /sound. See README.md for the two variables and the number's setting.
 */
import { createServer } from "node:http";
import { defaultEngine, twilioCalls } from "@heyanurai/voice/node";
import { WebSocketServer } from "ws";

const { PUBLIC_HOST, TWILIO_AUTH_TOKEN, PORT = "8080" } = process.env;
if (!PUBLIC_HOST || !TWILIO_AUTH_TOKEN) {
  console.error("Set PUBLIC_HOST (voice.example.com) and TWILIO_AUTH_TOKEN: see README.md.");
  process.exit(1);
}

const engine = defaultEngine({ app: "voice-example-twilio" });
await engine.setOn(true); // the models are fetched the first time
await engine.fetchBehind();
await engine.warm();

const calls = twilioCalls({
  engine,
  authToken: TWILIO_AUTH_TOKEN,
  url: `https://${PUBLIC_HOST}/call`,
  soundUrl: `wss://${PUBLIC_HOST}/sound`,
  conversation: (call) => ({
    greeting: "Hi! Say anything, and I'll say it back. Say goodbye to hang up.",
    // Your agent goes here. Anyone with the number can talk to it: give it nothing to do that a
    // stranger shouldn't.
    agent: (line) => `You said: ${line}`,
    onEvent: (e) => {
      if (e.kind === "heard" || e.kind === "speaking") console.log(call.id, e.kind, e.text);
      if (e.kind === "turn") console.log(call.id, `answered in ${e.ms} ms`);
    },
  }),
});

const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/call") return res.writeHead(404).end();
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 100_000) return res.writeHead(413).end();
  }
  const fields = Object.fromEntries(new URLSearchParams(body));
  const signature = req.headers["x-twilio-signature"];
  const xml = calls.answer(fields, typeof signature === "string" ? signature : undefined);
  if (!xml) return res.writeHead(403).end();
  res.writeHead(200, { "content-type": "text/xml" }).end(xml);
});
new WebSocketServer({ server, path: "/sound", maxPayload: 100_000 }).on("connection", (socket) =>
  calls.connect(socket),
);
server.listen(Number(PORT), "127.0.0.1", () => console.log(`Ready for calls on port ${PORT}.`));

for (const ending of ["SIGINT", "SIGTERM"])
  process.on(ending, async () => {
    calls.close();
    await engine.close();
    process.exit(0);
  });
