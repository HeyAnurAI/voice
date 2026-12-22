import type { VoiceInfo } from "../../catalog.ts";
import type { HearingPart, SpeakingPart } from "../parts.ts";
import { wavOf } from "../wavs.ts";

/**
 * Hearing and speaking by a service, with your key: what is said goes to it. Each is offered
 * only when its key is given or set (`OPENAI_API_KEY`, `DEEPGRAM_API_KEY`, `ELEVENLABS_API_KEY`,
 * `CARTESIA_API_KEY`).
 * Plain HTTP: no SDK, nothing downloaded.
 */
export type CloudOptions = {
  /** The service's key; its environment variable when left out. */
  apiKey?: string;
  /** The service's model; a quick one when left out. */
  model?: string;
};

/** A key that's wrong or not there: trying again won't help, so the engine doesn't. */
const permanent = (message: string) => Object.assign(new Error(message), { permanent: true });

function keyOf(given: string | undefined, env: string, service: string): () => string {
  return () => {
    const key = given ?? process.env[env];
    if (!key) throw permanent(`${service} needs a key: set ${env}.`);
    return key;
  };
}

/** The answer, or why not in the service's own words; a refused key is permanent. */
async function answered(res: Response, service: string): Promise<Response> {
  if (res.ok) return res;
  const body = await res.text().catch(() => "");
  // The service's own words where it answers in JSON: {"message"}, {"error":{"message"}}, {"detail"}.
  let why = body;
  try {
    const j = JSON.parse(body) as {
      message?: unknown;
      err_msg?: unknown;
      error?: { message?: unknown };
      detail?: unknown;
    };
    const detail = j.detail as { message?: unknown } | string | undefined;
    const said = [
      j.error?.message,
      j.message,
      j.err_msg,
      typeof detail === "object" ? detail.message : detail,
    ].find((m): m is string => typeof m === "string");
    if (said) why = said;
  } catch {
    // Not JSON: its text as it is.
  }
  why = why.slice(0, 300);
  const message = `${service} answered ${String(res.status)}${why ? `: ${why}` : ""}`;
  throw res.status === 401 || res.status === 403 ? permanent(message) : new Error(message);
}

/** 16 kHz sound as a WAV, the one format every service takes. */
function wavFrom(pcm: Float32Array): Uint8Array<ArrayBuffer> {
  const ints = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++)
    ints[i] = Math.max(-32768, Math.min(32767, Math.round((pcm[i] ?? 0) * 32767)));
  return wavOf(ints, 16_000) as Uint8Array<ArrayBuffer>;
}

/** Raw 16-bit sound as a WAV piece. */
async function wavPiece(res: Response, rate: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  return wavOf(new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2)), rate);
}

const CLOUD = { bytes: 0, has: () => Promise.resolve(true) } as const;

/** A model's name for people, where it is one of the quick ones offered by default. */
const NAMES: Record<string, string> = {
  "gpt-4o-mini-transcribe": "GPT-4o mini Transcribe",
  "gpt-4o-transcribe": "GPT-4o Transcribe",
  "gpt-4o-mini-tts": "GPT-4o mini TTS",
  "nova-3": "Nova-3",
  eleven_flash_v2_5: "Flash v2.5",
  eleven_turbo_v2_5: "Turbo v2.5",
  eleven_multilingual_v2: "Multilingual v2",
  "ink-whisper": "Ink Whisper",
  "sonic-3.6": "Sonic 3.6",
};
const named = (service: string, model: string) => `${service} ${NAMES[model] ?? model}`;

/** OpenAI's transcription: `gpt-4o-mini-transcribe` when no model is given. */
export function openaiHearing(o: CloudOptions = {}): HearingPart {
  const key = keyOf(o.apiKey, "OPENAI_API_KEY", "OpenAI");
  const model = o.model ?? "gpt-4o-mini-transcribe";
  return {
    ...CLOUD,
    name: "openai-hear",
    sendsTo: "OpenAI",
    label: named("OpenAI", model),
    about: "Sends what you say to OpenAI",
    licence: "OpenAI's terms",
    ready: async () => {
      await answered(
        await fetch("https://api.openai.com/v1/models", {
          headers: { authorization: `Bearer ${key()}` },
        }),
        "OpenAI",
      );
    },
    hear: async (pcm) => {
      const form = new FormData();
      form.append("model", model);
      form.append("file", new Blob([wavFrom(pcm)], { type: "audio/wav" }), "said.wav");
      const res = await answered(
        await fetch("https://api.openai.com/v1/audio/transcriptions", {
          method: "POST",
          headers: { authorization: `Bearer ${key()}` },
          body: form,
        }),
        "OpenAI",
      );
      return ((await res.json()) as { text?: string }).text?.trim() ?? "";
    },
  };
}

const OPENAI_VOICES = [
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "fable",
  "nova",
  "onyx",
  "sage",
  "shimmer",
  "verse",
] as const;

/** OpenAI's speech: `gpt-4o-mini-tts` when no model is given. */
export function openaiSpeech(o: CloudOptions = {}): SpeakingPart {
  const key = keyOf(o.apiKey, "OPENAI_API_KEY", "OpenAI");
  const model = o.model ?? "gpt-4o-mini-tts";
  return {
    ...CLOUD,
    name: "openai-speak",
    sendsTo: "OpenAI",
    label: named("OpenAI", model),
    about: "Sends the replies to OpenAI to be said",
    licence: "OpenAI's terms",
    voices: OPENAI_VOICES.map((name) => ({ name, language: "en" })),
    ready: async () => {
      await answered(
        await fetch("https://api.openai.com/v1/models", {
          headers: { authorization: `Bearer ${key()}` },
        }),
        "OpenAI",
      );
    },
    speak: async (text, { piece, voice }) => {
      const res = await answered(
        await fetch("https://api.openai.com/v1/audio/speech", {
          method: "POST",
          headers: { authorization: `Bearer ${key()}`, "content-type": "application/json" },
          body: JSON.stringify({
            model,
            input: text,
            voice: OPENAI_VOICES.find((v) => v === voice) ?? "alloy",
            response_format: "pcm",
          }),
        }),
        "OpenAI",
      );
      piece(await wavPiece(res, 24_000));
    },
  };
}

/** Deepgram's transcription: `nova-3` when no model is given. */
export function deepgramHearing(o: CloudOptions = {}): HearingPart {
  const key = keyOf(o.apiKey, "DEEPGRAM_API_KEY", "Deepgram");
  const model = o.model ?? "nova-3";
  return {
    ...CLOUD,
    name: "deepgram-hear",
    sendsTo: "Deepgram",
    label: named("Deepgram", model),
    about: "Sends what you say to Deepgram",
    licence: "Deepgram's terms",
    ready: async () => {
      await answered(
        await fetch("https://api.deepgram.com/v1/projects", {
          headers: { authorization: `Token ${key()}` },
        }),
        "Deepgram",
      );
    },
    hear: async (pcm) => {
      const res = await answered(
        await fetch(
          `https://api.deepgram.com/v1/listen?model=${encodeURIComponent(model)}&smart_format=true`,
          {
            method: "POST",
            headers: { authorization: `Token ${key()}`, "content-type": "audio/wav" },
            body: wavFrom(pcm),
          },
        ),
        "Deepgram",
      );
      const j = (await res.json()) as {
        results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
      };
      return j.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "";
    },
  };
}

/** ElevenLabs' speech, in the account's voices: `eleven_flash_v2_5` when no model is given. */
export function elevenLabsSpeech(o: CloudOptions = {}): SpeakingPart {
  const key = keyOf(o.apiKey, "ELEVENLABS_API_KEY", "ElevenLabs");
  const model = o.model ?? "eleven_flash_v2_5";
  // A voice is picked by name; the service is given its id.
  let voices: (VoiceInfo & { id: string })[] = [];
  return {
    ...CLOUD,
    name: "elevenlabs-speak",
    sendsTo: "ElevenLabs",
    label: named("ElevenLabs", model),
    about: "Sends the replies to ElevenLabs to be said",
    licence: "ElevenLabs' terms",
    get voices() {
      return voices.map(({ name, about }) => ({ name, ...(about ? { about } : {}) }));
    },
    ready: async () => {
      const res = await answered(
        await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": key() } }),
        "ElevenLabs",
      );
      const j = (await res.json()) as {
        voices?: { voice_id: string; name: string; labels?: Record<string, string> }[];
      };
      voices = (j.voices ?? []).map((v) => {
        const about = [v.labels?.accent, v.labels?.description].filter(Boolean).join(", ");
        return { id: v.voice_id, name: v.name, ...(about ? { about } : {}) };
      });
      if (!voices.length) throw permanent("ElevenLabs has no voices on this account.");
    },
    speak: async (text, { piece, voice }) => {
      const id = (voices.find((v) => v.name === voice) ?? voices[0])?.id;
      if (!id) throw new Error("ElevenLabs isn't ready: no voice yet.");
      const res = await answered(
        await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(id)}?output_format=pcm_16000`,
          {
            method: "POST",
            headers: { "xi-api-key": key(), "content-type": "application/json" },
            body: JSON.stringify({ text, model_id: model }),
          },
        ),
        "ElevenLabs",
      );
      piece(await wavPiece(res, 16_000));
    },
  };
}

const CARTESIA = "https://api.cartesia.ai";
/** Cartesia keeps each dated version's requests and answers as they were. */
const cartesiaHeaders = (key: string) => ({
  authorization: `Bearer ${key}`,
  "cartesia-version": "2026-08-14",
});

/** Cartesia's transcription, in English: `ink-whisper` when no model is given (its `ink-2` only streams). */
export function cartesiaHearing(o: CloudOptions = {}): HearingPart {
  const key = keyOf(o.apiKey, "CARTESIA_API_KEY", "Cartesia");
  const model = o.model ?? "ink-whisper";
  return {
    ...CLOUD,
    name: "cartesia-hear",
    sendsTo: "Cartesia",
    label: named("Cartesia", model),
    about: "Sends what you say to Cartesia",
    licence: "Cartesia's terms",
    ready: async () => {
      await answered(
        await fetch(`${CARTESIA}/voices?limit=1`, { headers: cartesiaHeaders(key()) }),
        "Cartesia",
      );
    },
    hear: async (pcm) => {
      const form = new FormData();
      form.append("model", model);
      form.append("language", "en");
      form.append("file", new Blob([wavFrom(pcm)], { type: "audio/wav" }), "said.wav");
      const res = await answered(
        await fetch(`${CARTESIA}/stt`, {
          method: "POST",
          headers: cartesiaHeaders(key()),
          body: form,
        }),
        "Cartesia",
      );
      return ((await res.json()) as { text?: string }).text?.trim() ?? "";
    },
  };
}

type CartesiaVoice = {
  id: string;
  name: string;
  tagline?: string | null;
  accents?: { accent: string; locale: string; is_native: boolean }[];
};

/** "British, measured expert": its own English accent, and what Cartesia says it is like. */
function cartesiaAbout(v: CartesiaVoice): string {
  const own = v.accents?.find((a) => a.is_native && a.locale.startsWith("en"));
  const accent = own?.accent.replace(/^general-/, "").replaceAll("-", " ");
  const about = [accent, v.tagline?.toLowerCase()].filter(Boolean).join(", ");
  return about.charAt(0).toUpperCase() + about.slice(1);
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Cartesia's speech: `sonic-3.6` when no model is given. Its picker has the account's own voices,
 * then the first hundred English ones of Cartesia's; any other is given by its id.
 */
export function cartesiaSpeech(o: CloudOptions = {}): SpeakingPart {
  const key = keyOf(o.apiKey, "CARTESIA_API_KEY", "Cartesia");
  const model = o.model ?? "sonic-3.6";
  // A voice is picked by name; the service is given its id.
  let voices: (VoiceInfo & { id: string })[] = [];
  const listed = async (which: string): Promise<CartesiaVoice[]> => {
    const res = await answered(
      await fetch(`${CARTESIA}/voices?limit=100&${which}`, { headers: cartesiaHeaders(key()) }),
      "Cartesia",
    );
    return ((await res.json()) as { data?: CartesiaVoice[] }).data ?? [];
  };
  return {
    ...CLOUD,
    name: "cartesia-speak",
    sendsTo: "Cartesia",
    label: named("Cartesia", model),
    about: "Sends the replies to Cartesia to be said",
    licence: "Cartesia's terms",
    get voices() {
      return voices.map(({ name, about }) => ({ name, ...(about ? { about } : {}) }));
    },
    ready: async () => {
      const both = await Promise.all([listed("is_owner=true"), listed("language=en")]);
      const ids = new Set<string>();
      const names = new Set<string>();
      const found: typeof voices = [];
      for (const v of both.flat()) {
        if (ids.has(v.id)) continue;
        ids.add(v.id);
        // Some of its voices share a name, and a voice is picked by it: the later ones say more.
        let name = v.name;
        if (names.has(name) && v.tagline) name = `${v.name} (${v.tagline})`;
        if (names.has(name)) name = `${v.name} (${v.id.slice(0, 8)})`;
        names.add(name);
        const about = cartesiaAbout(v);
        found.push({ id: v.id, name, ...(about ? { about } : {}) });
      }
      if (!found.length) throw permanent("Cartesia has no voices for this account.");
      voices = found;
    },
    speak: async (text, { piece, voice }) => {
      const id =
        voices.find((v) => v.name === voice)?.id ??
        (voice && UUID.test(voice) ? voice : voices[0]?.id);
      if (!id) throw new Error("Cartesia isn't ready: no voice yet.");
      const res = await answered(
        await fetch(`${CARTESIA}/tts/bytes`, {
          method: "POST",
          headers: { ...cartesiaHeaders(key()), "content-type": "application/json" },
          body: JSON.stringify({
            model_id: model,
            transcript: text,
            voice: id,
            output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: 24_000 },
          }),
        }),
        "Cartesia",
      );
      piece(await wavPiece(res, 24_000));
    },
  };
}

/** The cloud parts whose keys are set, to offer beside the local ones. */
export function cloudChoices(env: NodeJS.ProcessEnv = process.env): {
  hear: HearingPart[];
  speak: SpeakingPart[];
} {
  return {
    hear: [
      ...(env.DEEPGRAM_API_KEY ? [deepgramHearing()] : []),
      ...(env.CARTESIA_API_KEY ? [cartesiaHearing()] : []),
      ...(env.OPENAI_API_KEY ? [openaiHearing()] : []),
    ],
    speak: [
      ...(env.ELEVENLABS_API_KEY ? [elevenLabsSpeech()] : []),
      ...(env.CARTESIA_API_KEY ? [cartesiaSpeech()] : []),
      ...(env.OPENAI_API_KEY ? [openaiSpeech()] : []),
    ],
  };
}
