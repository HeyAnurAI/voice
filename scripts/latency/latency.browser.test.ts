import { expect, inject, it } from "vitest";
import { commands } from "vitest/browser";
import { remoteEngine, type EngineCall } from "../../src/remote.ts";
import { TestConversation } from "../../src/testing.ts";
import type { Agent } from "../../src/types.ts";
import { fixedAgent } from "./fixed-agent.ts";

declare module "vitest" {
  interface ProvidedContext {
    model: string;
    lines: string[];
  }
}

const call = commands as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
const engine = remoteEngine(((name: string, args: unknown) =>
  call.voice?.(name, args)) as EngineCall);

/** The model in Ollama, its answer streamed as it is written, one turn at a time. */
const ollama: Agent = async function* (line, { signal }) {
  const res = await fetch("http://localhost:11434/api/chat", {
    method: "POST",
    signal,
    body: JSON.stringify({
      model: inject("model"),
      stream: true,
      keep_alive: "30m",
      messages: [
        {
          role: "system",
          content: "You are a voice assistant. Answer in one or two short spoken sentences.",
        },
        { role: "user", content: line },
      ],
    }),
  });
  if (!res.body) throw new Error(`Ollama answered ${String(res.status)}.`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    rest += value;
    for (let at = rest.indexOf("\n"); at >= 0; at = rest.indexOf("\n")) {
      const one = rest.slice(0, at).trim();
      rest = rest.slice(at + 1);
      const text = one
        ? ((JSON.parse(one) as { message?: { content?: string } }).message?.content ?? "")
        : "";
      if (text) yield text;
    }
  }
};

/** Ollama's model, or with OLLAMA_MODEL=none an agent that answers at once (fixed-agent.ts). */
const agent = inject("model") === "none" ? fixedAgent() : ollama;

/** A 16-bit WAV's samples, and how long its sound goes on after the last of the voice, in ms. */
function trailing(wav: Uint8Array): number {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let at = 12;
  while (at + 8 <= wav.length && String.fromCharCode(...wav.subarray(at, at + 4)) !== "data")
    at += 8 + view.getUint32(at + 4, true);
  const rate = view.getUint32(24, true);
  const n = Math.floor((wav.length - at - 8) / 2);
  let top = 0;
  for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(view.getInt16(at + 8 + i * 2, true)));
  let last = n - 1;
  while (last > 0 && Math.abs(view.getInt16(at + 8 + last * 2, true)) < top * 0.03) last--;
  return ((n - 1 - last) / rate) * 1000;
}

it("times each turn of a fully local voice", async () => {
  const rows: Record<string, unknown>[] = [];
  const skipped: string[] = [];
  const names = inject("lines");
  // The first turn loads what isn't loaded yet: said, and not counted.
  for (const [i, name] of [names[0] ?? "", ...names].entries()) {
    const bytes = Uint8Array.from(atob((await call.line?.(name)) as string), (c) =>
      c.charCodeAt(0),
    );
    // Each turn's own hearing, as the conversation tells it.
    const hearings: { ms: number; audioMs: number }[] = [];
    const talk = await TestConversation.start({
      engine,
      agent,
      fillers: false,
      onEvent: (e) => {
        if (e.kind === "hearing") hearings.push({ ms: e.ms, audioMs: e.audioMs });
      },
    });
    try {
      const from = talk.timeline.length;
      const played = await talk.play(bytes.slice());
      // The reply's first sound, and the reply said to the end: looked for from before it played.
      const found = (kind: string) => talk.timeline.slice(from).find((e) => e.kind === kind);
      const until = Date.now() + 60_000;
      const replied = () => {
        const at = talk.timeline.slice(from).findIndex((e) => e.kind === "turn");
        return at >= 0 && talk.timeline.slice(from + at).some((e) => e.kind === "idle");
      };
      // A command ("stop", "never mind") is the conversation's own: there is no reply to time.
      const command = () => talk.turns.find((t) => t.command)?.command;
      while (!replied() && !command() && Date.now() < until)
        await new Promise((r) => setTimeout(r, 50));
      const sound = found("turn");
      if (!sound) {
        if (i > 0)
          skipped.push(
            `${name} (${command() ?? `no reply; heard "${talk.turns[0]?.heard ?? ""}"`})`,
          );
        continue;
      }
      const said = talk.timeline
        .slice(from)
        .filter((e) => e.kind === "speaking")
        .map((e) => ("text" in e ? e.text : ""));
      // From the last of the voice in the recording to the reply's first sound, both since the start.
      const lastWord = played.end - trailing(bytes);
      if (i > 0)
        rows.push({
          line: name,
          heard: talk.turns[0]?.heard ?? "",
          reply: said.join(" "),
          fromLastWordMs: Math.round(sound.sinceStartMs - lastWord),
          // The turn's own hearing: how long it took, for how much sound (it runs in the pause).
          ...(hearings.length
            ? { hearingTookMs: hearings.at(-1)?.ms, hearingAudioMs: hearings.at(-1)?.audioMs }
            : {}),
          ...talk.turns[0]?.numbers,
        });
    } finally {
      await talk.stop();
    }
  }
  await call.keep?.({ rows, skipped });
  expect(rows.length + skipped.length).toBe(names.length);
});
