import { defaultEngine, engineCalls, type VoiceEngine } from "@heyanurai/voice/node";

// The engine runs the speech models in Node: never in the browser or on the Edge runtime.
export const runtime = "nodejs";

// Made on the first call, not on import: `next build` imports this file too.
let engine: VoiceEngine | null = null;
const calls = engineCalls(() => {
  if (!engine) {
    engine = defaultEngine();
    void engine.setOn(true); // fetches the models on first use, behind the app
  }
  return engine;
}) as Record<string, (args: unknown) => Promise<unknown>>;

// Every engine call the page makes: POST /voice/status, /voice/hear, /voice/speak, …
export async function POST(req: Request, { params }: { params: Promise<{ call: string }> }) {
  const { call } = await params;
  // "set" can switch voice off, which removes the models' files: keep it from the page.
  if (call === "set" || !Object.hasOwn(calls, call)) return new Response(null, { status: 404 });
  return Response.json(await calls[call]!(await req.json()));
}
