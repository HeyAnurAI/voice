import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fetchTo, setStallForTests } from "./fetch-to.ts";

const BODY = "the model's bytes";
const SHA = createHash("sha256").update(BODY).digest("hex");
let server: Server;
let base = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    res.writeHead(200);
    // /stall sends a little, then nothing more.
    if (req.url === "/stall") res.write("a little");
    else res.end(BODY);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`;
  setStallForTests(150);
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
  setStallForTests(60_000);
});
const folder = () => mkdtempSync(path.join(tmpdir(), "voice-fetch-"));

describe("fetching a model's file", () => {
  it("lands a file that is the one its makers published", async () => {
    const dir = folder();
    await fetchTo(`${base}/ok`, path.join(dir, "m.onnx"), SHA);
    expect(readFileSync(path.join(dir, "m.onnx"), "utf8")).toBe(BODY);
    expect(readdirSync(dir)).toEqual(["m.onnx"]);
  });

  it("leaves nothing behind when the file isn't theirs, stalls, or is stopped", async () => {
    const dir = folder();
    await expect(fetchTo(`${base}/ok`, path.join(dir, "a.onnx"), "0".repeat(64))).rejects.toThrow(
      "isn't the file its makers published",
    );
    await expect(fetchTo(`${base}/stall`, path.join(dir, "b.onnx"))).rejects.toThrow();
    const stop = new AbortController();
    setTimeout(() => {
      stop.abort();
    }, 50);
    await expect(
      fetchTo(`${base}/stall`, path.join(dir, "c.onnx"), undefined, stop.signal),
    ).rejects.toThrow();
    expect(readdirSync(dir)).toEqual([]);
  });
});
