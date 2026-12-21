import { afterEach, describe, expect, it, vi } from "vitest";
import { readWav } from "../wavs.ts";
import {
  cloudChoices,
  deepgramHearing,
  elevenLabsSpeech,
  openaiHearing,
  openaiSpeech,
} from "./cloud.ts";

type Call = { url: string; init: RequestInit | undefined };
const calls: Call[] = [];

/** A stand-in for the services: each URL answered as given, every call kept. */
function serviceAnswers(answers: Record<string, () => Response>) {
  calls.length = 0;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const hit = Object.keys(answers).find((k) => url.startsWith(k));
    return Promise.resolve(
      hit ? (answers[hit] as () => Response)() : new Response("", { status: 404 }),
    );
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
});

const ctx = { dir: "/nowhere", fetching: () => undefined };
const header = (c: Call | undefined, name: string) =>
  new Headers(c?.init?.headers).get(name) ?? undefined;
const pcm = new Float32Array(16_000).fill(0.1);
const raw = (samples: number) => new Response(new Uint8Array(samples * 2));

describe("cloud hearing", () => {
  it("sends Deepgram a WAV with the key and reads its transcript", async () => {
    serviceAnswers({
      "https://api.deepgram.com/v1/projects": () => Response.json({ projects: [] }),
      "https://api.deepgram.com/v1/listen": () =>
        Response.json({
          results: { channels: [{ alternatives: [{ transcript: " Move it to five. " }] }] },
        }),
    });
    const part = deepgramHearing({ apiKey: "dg" });
    await part.ready(ctx);
    expect(await part.hear(pcm, ctx)).toBe("Move it to five.");
    const listen = calls.at(-1);
    expect(listen?.url).toContain("model=nova-3");
    expect(header(listen, "authorization")).toBe("Token dg");
    expect(header(listen, "content-type")).toBe("audio/wav");
    expect(readWav(listen?.init?.body as Uint8Array).rate).toBe(16_000);
  });

  it("sends OpenAI the sound as a file, on the model asked for", async () => {
    serviceAnswers({
      "https://api.openai.com/v1/audio/transcriptions": () => Response.json({ text: "Hello." }),
    });
    const part = openaiHearing({ apiKey: "oa", model: "gpt-4o-transcribe" });
    expect(await part.hear(pcm, ctx)).toBe("Hello.");
    const form = calls[0]?.init?.body as FormData;
    expect(form.get("model")).toBe("gpt-4o-transcribe");
    expect(form.get("file")).toBeInstanceOf(Blob);
    expect(header(calls[0], "authorization")).toBe("Bearer oa");
  });

  it("says a refused key once, as permanent, and a missing one before any call", async () => {
    serviceAnswers({
      "https://api.deepgram.com/v1/projects": () =>
        new Response("Invalid credentials", { status: 401 }),
    });
    await expect(deepgramHearing({ apiKey: "bad" }).ready(ctx)).rejects.toMatchObject({
      message: expect.stringContaining("Deepgram answered 401: Invalid credentials") as string,
      permanent: true,
    });
    const was = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      calls.length = 0;
      await expect(openaiHearing().ready(ctx)).rejects.toMatchObject({
        message: "OpenAI needs a key: set OPENAI_API_KEY.",
        permanent: true,
      });
      expect(calls).toHaveLength(0);
    } finally {
      if (was !== undefined) process.env.OPENAI_API_KEY = was;
    }
  });

  it("keeps a server's failure worth trying again", async () => {
    serviceAnswers({
      "https://api.deepgram.com/v1/listen": () => new Response("busy", { status: 503 }),
    });
    const failed = await deepgramHearing({ apiKey: "dg" })
      .hear(pcm, ctx)
      .catch((e: unknown) => e as Error & { permanent?: boolean });
    expect(failed).toBeInstanceOf(Error);
    expect((failed as { permanent?: boolean }).permanent).toBeUndefined();
  });
});

describe("cloud speaking", () => {
  it("says a line in the ElevenLabs voice picked by name, as a WAV", async () => {
    serviceAnswers({
      "https://api.elevenlabs.io/v1/voices": () =>
        Response.json({
          voices: [
            { voice_id: "id-a", name: "Aria", labels: { accent: "American" } },
            { voice_id: "id-b", name: "Brian" },
          ],
        }),
      "https://api.elevenlabs.io/v1/text-to-speech/": () => raw(1600),
    });
    const part = elevenLabsSpeech({ apiKey: "xi" });
    await part.ready(ctx);
    expect(part.voices).toEqual([{ name: "Aria", about: "American" }, { name: "Brian" }]);
    const pieces: Uint8Array[] = [];
    await part.speak("Hi.", { ...ctx, voice: "Brian", piece: (w) => pieces.push(w) });
    expect(calls.at(-1)?.url).toContain("/text-to-speech/id-b?output_format=pcm_16000");
    expect(header(calls.at(-1), "xi-api-key")).toBe("xi");
    const said = readWav(pieces[0] as Uint8Array);
    expect(said.rate).toBe(16_000);
    expect(said.pcm.length).toBe(1600);
    // An unknown name is the first voice.
    await part.speak("Hi.", { ...ctx, voice: "Nobody", piece: () => undefined });
    expect(calls.at(-1)?.url).toContain("/text-to-speech/id-a?");
  });

  it("says a line in OpenAI's voice at 24 kHz", async () => {
    serviceAnswers({ "https://api.openai.com/v1/audio/speech": () => raw(2400) });
    const part = openaiSpeech({ apiKey: "oa" });
    const pieces: Uint8Array[] = [];
    await part.speak("Hi.", { ...ctx, voice: "nova", piece: (w) => pieces.push(w) });
    const body = JSON.parse(calls[0]?.init?.body as string) as Record<string, string>;
    expect(body).toMatchObject({ model: "gpt-4o-mini-tts", voice: "nova", response_format: "pcm" });
    expect(readWav(pieces[0] as Uint8Array).rate).toBe(24_000);
  });
});

describe("cloudChoices", () => {
  it("offers only the services whose keys are set", () => {
    const names = (env: NodeJS.ProcessEnv) => {
      const c = cloudChoices(env);
      return [...c.hear, ...c.speak].map((p) => p.name);
    };
    expect(names({})).toEqual([]);
    expect(names({ DEEPGRAM_API_KEY: "x" })).toEqual(["deepgram-hear"]);
    expect(names({ OPENAI_API_KEY: "x", ELEVENLABS_API_KEY: "y" })).toEqual([
      "openai-hear",
      "elevenlabs-speak",
      "openai-speak",
    ]);
  });
});
