/**
 * The talk page `serve` gives at `/`: a conversation with the server's engine and agent,
 * the models' download shown until they are here.
 */
import { Conversation, remoteAgent, remoteEngine, type EngineCall } from "../index.ts";

const post = async (to: string, body: unknown): Promise<unknown> => {
  const res = await fetch(to, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${to}: ${String(res.status)}`);
  return res.json();
};
const call = ((name: string, args: unknown) => post(`/engine/${name}`, args)) as EngineCall;

const conversation = new Conversation({
  engine: remoteEngine(call),
  agent: remoteAgent("/agent"),
  tapUrl: "/lib/tap.worklet.js",
});

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = el<HTMLDivElement>("status");
const talk = el<HTMLButtonElement>("talk");
const phase = el<HTMLDivElement>("phase");
const heard = el<HTMLDivElement>("heard");
const caption = el<HTMLDivElement>("caption");
const form = el<HTMLFormElement>("form");
const type = el<HTMLInputElement>("type");
const mute = el<HTMLButtonElement>("mute");

const PHASES = { listening: "Listening", working: "Working", speaking: "Speaking" } as const;

function render(): void {
  const s = conversation.get();
  talk.textContent = s.on ? "Stop" : "Talk";
  talk.dataset.on = String(s.on);
  phase.textContent = !s.on ? "" : !s.micOn ? "Microphone off" : PHASES[s.phase];
  heard.textContent = s.heard;
  const settled = document.createElement("span");
  settled.textContent = s.caption.slice(0, s.settled);
  const rest = document.createElement("span");
  rest.className = "rest";
  rest.textContent = s.caption.slice(s.settled);
  caption.replaceChildren(settled, rest);
  mute.textContent = s.muted ? "Unmute" : "Mute";
}
conversation.subscribe(render);
render();

async function start(): Promise<boolean> {
  if (conversation.get().on) return true;
  try {
    await conversation.start();
    return true;
  } catch {
    status.textContent = "Allow the microphone to talk.";
    return false;
  }
}

talk.addEventListener("click", () => {
  if (conversation.get().on) conversation.stop();
  else void start();
});
mute.addEventListener("click", () => {
  conversation.setMuted(!conversation.get().muted);
});
type.addEventListener("input", () => {
  conversation.setTyping(type.value.trim() !== "");
});
form.addEventListener("submit", (e) => {
  e.preventDefault();
  const line = type.value.trim();
  if (!line) return;
  type.value = "";
  void start().then((on) => (on ? conversation.send(line) : undefined));
});

type Now = { hear: string; speak: string; turn: string; progress: number | null };

/** The models' download, until hearing is ready; then what can't be done, if anything. */
async function watch(): Promise<void> {
  for (;;) {
    const now = (await post("/engine/status", {}).catch(() => null)) as Now | null;
    if (now) {
      talk.disabled = now.hear !== "ready";
      const coming = [now.hear, now.speak, now.turn].includes("getting");
      if (coming && now.progress !== null)
        status.textContent = `Getting the voice models: ${String(Math.round(now.progress * 100))}%`;
      else if (coming) status.textContent = "Getting the voice models…";
      else if (now.hear !== "ready")
        status.textContent = "Couldn't get hearing ready: see the server's log.";
      else if (now.speak !== "ready")
        status.textContent = "Replies are shown, not said: speaking isn't ready here.";
      else status.textContent = "";
      if (!coming && now.hear === "ready") return;
    } else status.textContent = "Can't reach the server.";
    await new Promise((r) => setTimeout(r, 1000));
  }
}
void watch();
