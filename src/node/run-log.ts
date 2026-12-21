import { appendFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

/** Where runs' logs go by default: the system's temporary folder, which it clears in time too. */
export const defaultLogDir = () => path.join(tmpdir(), "heyanurai-voice", "logs");

/** How long a run's log is kept: removed when a later run starts. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export type RunLog = {
  /** The file this run's log goes to. */
  file: string;
  /** One thing that happened, as a JSON line with its time. */
  write: (what: string, data?: Record<string, unknown>) => void;
};

/**
 * A log for this run: one JSON line for each thing that happened (the page's events, each line
 * asked of the agent and how it was answered), so a turn that went wrong can be looked at
 * afterwards. Logs older than a week are removed. Writing never throws.
 */
export async function runLog(dir: string = defaultLogDir()): Promise<RunLog> {
  // This person's only: it holds what they said, and a temporary folder can be shared (Linux).
  await mkdir(dir, { recursive: true, mode: 0o700 }).catch(() => undefined);
  const now = Date.now();
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    if (!name.endsWith(".jsonl")) continue;
    const at = path.join(dir, name);
    const st = await stat(at).catch(() => null);
    if (st && now - st.mtimeMs > KEEP_MS) await rm(at, { force: true }).catch(() => undefined);
  }
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `${stamp}-${String(process.pid)}.jsonl`);
  // In order, one after another: lines never interleave.
  let queue = Promise.resolve();
  return {
    file,
    write: (what, data = {}) => {
      const line = `${JSON.stringify({ t: new Date().toISOString(), what, ...data })}\n`;
      queue = queue.then(() => appendFile(file, line, { mode: 0o600 }).catch(() => undefined));
    },
  };
}
