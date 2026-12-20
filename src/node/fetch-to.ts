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

/** A file fetched whole before it takes its name; with `sha256`, only if it is the file its makers published. */
export async function fetchTo(
  url: string,
  file: string,
  sha256?: string,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(url, signal ? { signal } : {});
  if (!res.ok || !res.body) throw new Error(`${url}: ${String(res.status)}`);
  await mkdir(path.dirname(file), { recursive: true });
  // Its own name while it comes: another app on this computer may be fetching the same file.
  const part = `${file}.${String(process.pid)}-${Math.random().toString(36).slice(2, 8)}.part`;
  const hash = createHash("sha256");
  const body = Readable.fromWeb(res.body as never);
  body.on("data", (chunk: Buffer) => hash.update(chunk));
  await pipeline(body, createWriteStream(part), signal ? { signal } : {});
  if (sha256 && hash.digest("hex") !== sha256) {
    await rm(part, { force: true });
    throw new Error(`${url} isn't the file its makers published.`);
  }
  await rename(part, file);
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
