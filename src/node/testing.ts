import { engineCalls } from "./calls.ts";
import type { VoiceEngine } from "./engine.ts";

type Calls = ReturnType<typeof engineCalls>;

/**
 * The engine, for a vitest browser test's page: give these as `test.browser.commands` in the
 * vitest config, and the page reaches the engine with
 * `remoteEngine((name, args) => commands.voice(name, args))` from `vitest/browser`. The engine is
 * switched on at the first call, its models fetched and loaded before it answers.
 */
export function voiceCommands(engine: VoiceEngine) {
  const calls = engineCalls(() => engine);
  let ready: Promise<void> | null = null;
  return {
    voice: async (_context: unknown, name: string, args: unknown): Promise<unknown> => {
      ready ??= (async () => {
        await engine.setOn(true);
        await engine.fetchBehind();
        await engine.warm();
      })();
      await ready;
      // Never switched off from a page: that removes the models' files.
      if (name === "set") throw new Error("A test can't switch the engine off.");
      const call = calls[name as keyof Calls] as ((args: unknown) => Promise<unknown>) | undefined;
      if (!call) throw new Error(`The engine has no call named ${name}.`);
      return call(args);
    },
  };
}
