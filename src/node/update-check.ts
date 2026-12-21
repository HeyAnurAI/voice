import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const FILE = ".update-check.json";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether `a` is a later version than `b` (plain major.minor.patch). */
export function newer(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

/**
 * The latest version on npm, if it is newer than `current`: asked of the registry at most once
 * a day (remembered in `dir`), given up on after `waitMs`. Null where it isn't newer, can't be
 * told, or isn't to be asked (CI, VOICE_NO_UPDATE_CHECK). Sends nothing but the request.
 */
export async function laterVersion(
  name: string,
  current: string,
  dir: string,
  waitMs = 1000,
): Promise<string | null> {
  if (process.env.CI || process.env.VOICE_NO_UPDATE_CHECK) return null;
  const file = path.join(dir, FILE);
  let latest: string | null = null;
  try {
    const kept = JSON.parse(await readFile(file, "utf8")) as { at?: number; latest?: string };
    if (kept.at && Date.now() - kept.at < DAY_MS && kept.latest) latest = kept.latest;
  } catch {
    // Not asked yet.
  }
  if (!latest) {
    try {
      const res = await fetch(`https://registry.npmjs.org/${name}/latest`, {
        signal: AbortSignal.timeout(waitMs),
        headers: { accept: "application/json" },
      });
      if (!res.ok) return null;
      latest = ((await res.json()) as { version?: string }).version ?? null;
      if (!latest) return null;
      await mkdir(dir, { recursive: true });
      await writeFile(file, JSON.stringify({ at: Date.now(), latest })).catch(() => undefined);
    } catch {
      // Offline, or slow: nothing said, and asked again next time.
      return null;
    }
  }
  return newer(latest, current) ? latest : null;
}
