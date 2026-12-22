import { describe, expect, it } from "vitest";
import { whyNoPhonon, type Computer } from "./phonon.ts";

const V3 = new Set("fpu avx avx2 bmi1 bmi2 f16c fma movbe".split(" "));
const ubuntu: Computer = { platform: "linux", arch: "x64", glibc: "2.35", cpu: V3 };

describe("where Phonon runs", () => {
  it("runs on macOS, Windows, and Linux on both chips", () => {
    const other = { glibc: null, cpu: null };
    expect(whyNoPhonon({ platform: "darwin", arch: "arm64", ...other })).toBeNull();
    expect(whyNoPhonon({ platform: "win32", arch: "x64", ...other })).toBeNull();
    expect(whyNoPhonon(ubuntu)).toBeNull();
    expect(whyNoPhonon({ ...ubuntu, glibc: "2.41" })).toBeNull();
    expect(whyNoPhonon({ ...ubuntu, arch: "arm64", cpu: null })).toBeNull();
  });

  it("says why it can't on an older Linux, another C library, or an older processor", () => {
    expect(whyNoPhonon({ ...ubuntu, glibc: "2.31" })).toMatch(/glibc 2\.35 or newer.*has 2\.31/);
    expect(whyNoPhonon({ ...ubuntu, glibc: null })).toMatch(/another C library/);
    expect(whyNoPhonon({ ...ubuntu, cpu: new Set(["fpu", "avx"]) })).toMatch(/AVX2/);
    expect(whyNoPhonon({ ...ubuntu, arch: "riscv64" })).toMatch(/no runner for linux on riscv64/);
  });

  it("doesn't refuse a processor it can't read", () => {
    expect(whyNoPhonon({ ...ubuntu, cpu: null })).toBeNull();
  });
});
