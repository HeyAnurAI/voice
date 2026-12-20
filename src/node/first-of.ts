import type { HearingPart } from "./parts.ts";

/**
 * The first of `parts` that gets ready on this computer, tried in order: Apple's speech where
 * the Mac has it, else Moonshine. Those after it are never fetched, and a copy of theirs from
 * before is removed, so a computer keeps only the one it uses.
 */
export function firstOf(parts: readonly HearingPart[]): HearingPart {
  const [first] = parts;
  if (!first) throw new Error("firstOf needs a part to try.");
  let chosen: HearingPart | null = null;
  const part = () => chosen ?? parts[parts.length - 1] ?? first;
  return {
    get name() {
      return part().name;
    },
    get bytes() {
      return part().bytes ?? 0;
    },
    get label() {
      return part().label ?? part().name;
    },
    get about() {
      return part().about ?? "";
    },
    get licence() {
      return part().licence ?? "";
    },
    has: async (context) => (await part().has?.(context)) ?? false,
    remove: async (context) => {
      for (const p of parts) await p.remove?.(context);
    },
    close: async () => {
      for (const p of parts) await p.close?.();
    },
    ready: async (context) => {
      let last: unknown = null;
      for (const [i, p] of parts.entries()) {
        try {
          await p.ready(context);
          chosen = p;
          for (const after of parts.slice(i + 1))
            await after.remove?.(context).catch(() => undefined);
          return;
        } catch (e) {
          // Stopped: the next isn't tried either.
          if (context.signal?.aborted) throw e;
          last = e;
        }
      }
      throw last instanceof Error ? last : new Error(String(last));
    },
    hear: (pcm, context) => part().hear(pcm, context),
    warm: async (context) => {
      await part().warm?.(context);
    },
  };
}
