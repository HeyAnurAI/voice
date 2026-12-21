import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));

/** serveStdio in its own process, with an engine that has no parts: each line in, each answer out. */
async function ask(lines: object[]): Promise<Record<string, unknown>[]> {
  const script = path.join(mkdtempSync(path.join(tmpdir(), "voice-stdio-")), "run.ts");
  writeFileSync(
    script,
    `import { serveStdio } from ${JSON.stringify(pathToFileURL(path.join(here, "stdio.ts")).href)};\n` +
      `serveStdio({ status: async () => ({ on: false }) } as never);\n`,
  );
  const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", script]);
  let out = "";
  child.stdout.on("data", (c: Buffer) => (out += c.toString("utf8")));
  child.stdin.end(lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  await new Promise((resolve) => child.on("close", resolve));
  return out
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

it("answers only the engine's own calls", async () => {
  const said = await ask([
    { id: "a", call: "constructor", args: {} },
    { id: "b", call: "toString", args: {} },
    { id: "c", call: "status", args: {} },
  ]);
  const by = Object.fromEntries(said.map((m) => [String(m.id), m] as const));
  expect(by.a).toEqual({ id: "a", error: "No such call." });
  expect(by.b).toEqual({ id: "b", error: "No such call." });
  expect(by.c?.result).toBeDefined();
});
