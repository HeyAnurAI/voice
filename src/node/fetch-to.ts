import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { access, lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const has = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/**
 * Bytes fetched within a run of `counted.run(counter, …)`: the engine counts each part's
 * download this way, so a part reports its progress without being told how.
 */
export const counted = new AsyncLocalStorage<{ got: number }>();

/** How long a fetch may go without a byte before it is given up on. */
let STALL_MS = 60_000;
/** For tests: how long a stall is. */
export function setStallForTests(ms: number): void {
  STALL_MS = ms;
}

/** A file fetched whole before it takes its name; with `sha256`, only if it is the file its makers published. */
export async function fetchTo(
  url: string,
  file: string,
  sha256?: string,
  signal?: AbortSignal,
): Promise<void> {
  // A fetch that stops coming for a while is given up on, to be tried again; not waited on forever.
  const stalled = new AbortController();
  let idle = setTimeout(() => {
    stalled.abort(new Error(`${url} stopped coming.`));
  }, STALL_MS);
  const nudge = () => {
    clearTimeout(idle);
    idle = setTimeout(() => {
      stalled.abort(new Error(`${url} stopped coming.`));
    }, STALL_MS);
  };
  const stop = signal ? AbortSignal.any([signal, stalled.signal]) : stalled.signal;
  // Its own name while it comes: another app on this computer may be fetching the same file.
  const part = `${file}.${String(process.pid)}-${Math.random().toString(36).slice(2, 8)}.part`;
  const counter = counted.getStore();
  let got = 0;
  try {
    const res = await fetch(url, { signal: stop });
    if (!res.ok || !res.body) throw new Error(`${url}: ${String(res.status)}`);
    await mkdir(path.dirname(file), { recursive: true });
    const hash = createHash("sha256");
    const body = Readable.fromWeb(res.body as never);
    body.on("data", (chunk: Buffer) => {
      hash.update(chunk);
      nudge();
      got += chunk.length;
      if (counter) counter.got += chunk.length;
    });
    await pipeline(body, createWriteStream(part), { signal: stop });
    if (sha256 && hash.digest("hex") !== sha256)
      throw new Error(`${url} isn't the file its makers published.`);
    await rename(part, file);
  } catch (e) {
    // Stopped, failed or wrong: what came of it goes, so tries never pile up.
    await rm(part, { force: true });
    if (counter) counter.got -= got;
    throw e;
  } finally {
    clearTimeout(idle);
  }
}

/** A file already here, counted as fetched (`counted`), so a part's bar starts where it is. */
export async function countHere(file: string): Promise<void> {
  const counter = counted.getStore();
  const st = await lstat(file).catch(() => null);
  if (counter && st?.isFile()) counter.got += st.size;
}

/**
 * Counts what a program fetches into `dir` by itself (`counted`), every half second until
 * `work` ends: a part whose runner fetches its own model still shows that coming.
 */
export async function countingInto<T>(dir: string, work: Promise<T>): Promise<T> {
  const counter = counted.getStore();
  if (!counter) return work;
  const from = counter.got;
  const before = await bytesIn(dir);
  const tick = setInterval(() => {
    void bytesIn(dir).then((now) => {
      counter.got = from + Math.max(0, now - before);
    });
  }, 500);
  try {
    return await work;
  } finally {
    clearInterval(tick);
    counter.got = from + Math.max(0, (await bytesIn(dir)) - before);
  }
}

/** The bytes under a folder, half-fetched files too; links aren't followed. Zero when it isn't there. */
export async function bytesIn(dir: string): Promise<number> {
  const names = await readdir(dir).catch(() => [] as string[]);
  let sum = 0;
  for (const name of names) {
    const at = path.join(dir, name);
    const st = await lstat(at).catch(() => null);
    if (st?.isDirectory()) sum += await bytesIn(at);
    else if (st?.isFile()) sum += st.size;
  }
  return sum;
}
