import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { phonon } from "./phonon.ts";
import { checkVoiceFile } from "./voice-file.ts";

const dir = mkdtempSync(path.join(tmpdir(), "voice-file-"));
/** A voice file as Gradium makes them, by its encoder; `cut` of its end is missing. */
function voice(name: string, made: Record<string, string> = {}, cut = 0): string {
  const header = Buffer.from(
    JSON.stringify({
      speaker_wavs: { dtype: "F32", shape: [1, 2, 4], data_offsets: [0, 32] },
      __metadata__: made,
    }),
  );
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(header.length));
  const all = Buffer.concat([size, header, Buffer.alloc(32)]);
  const file = path.join(dir, name);
  writeFileSync(file, all.subarray(0, all.length - cut));
  return file;
}
const other = (name: string, text: string) => {
  const file = path.join(dir, name);
  writeFileSync(file, text);
  return file;
};

describe("a voice file", () => {
  it("is taken whole, and says when it was made for another encoder", async () => {
    const ours = { sig: "ba7a5a45", epoch: "300" };
    expect(await checkVoiceFile(voice("ours.safetensors", ours))).toEqual({ madeFor: null });
    expect(await checkVoiceFile(voice("old.safetensors"))).toEqual({ madeFor: null });
    const theirs = voice("theirs.safetensors", { sig: "418f693b", epoch: "110" });
    expect(await checkVoiceFile(theirs)).toEqual({ madeFor: "418f693b@110" });
  });

  it.each([
    ["missing", () => path.join(dir, "none.safetensors"), /There is no voice file at .*none/],
    ["a folder", () => dir, /it is a folder/],
    ["a recording", () => other("me.wav", "RIFF"), /has to be made into a voice file first/],
    ["something else", () => other("a.safetensors", "not a voice at all"), /no safetensors header/],
    ["empty", () => other("b.safetensors", ""), /no safetensors header/],
    ["cut short", () => voice("cut.safetensors", {}, 5), /cut short/],
  ])("%s: refused, with why", async (_, file, why) => {
    await expect(checkVoiceFile(file())).rejects.toThrow(why);
  });
});

describe("Phonon with voices of the app's own", () => {
  const names = (part: ReturnType<typeof phonon>) => part.voices?.map((v) => v.name) ?? [];

  it("offers them all by name, in order, ahead of its own 25", () => {
    expect(names(phonon())).toHaveLength(25);
    expect(names(phonon())[0]).toBe("Harper");
    expect(names(phonon({ voices: [] }))).toEqual(names(phonon()));
    const part = phonon({
      voices: [
        { name: "Me", file: "me.safetensors" },
        { name: "Me, slower", file: "slow.safetensors" },
      ],
    });
    expect(names(part).slice(0, 3)).toEqual(["Me", "Me, slower", "Harper"]);
    expect(names(part)).toHaveLength(27);
  });

  it.each([
    [
      "two of one name",
      [
        ["Me", "a"],
        ["Me", "b"],
      ],
      /Two voices are named "Me"/,
    ],
    ["one named as Phonon's", [["Harper", "a"]], /"Harper" is one of Phonon's own voices/],
    ["no name", [[" ", "a"]], /The voice at a needs a name/],
    ["no file", [["Me", ""]], /The voice "Me" has no file/],
  ] as [string, [string, string][], RegExp][])("refuses %s", (_, given, why) => {
    expect(() => phonon({ voices: given.map(([name, file]) => ({ name, file })) })).toThrow(why);
  });

  it("asked for one whose file is missing, says which and why, and runs nothing", async () => {
    const part = phonon({
      voices: [
        { name: "Gone", file: path.join(dir, "none.safetensors") },
        { name: "Me", file: voice("me.safetensors") },
      ],
    });
    const piece = vi.fn();
    for (const stream of [false, true])
      await expect(part.speak("Hi.", { dir, piece, voice: "Gone", stream })).rejects.toThrow(
        /The voice "Gone" can't speak. There is no voice file at .*none/,
      );
    expect(piece).not.toHaveBeenCalled();
    expect(part.voices?.[0]?.error).toMatch(/There is no voice file/);
    expect(part.voices?.[1]?.error).toBeUndefined();
  });
});
