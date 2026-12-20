import { describe, expect, it } from "vitest";
import { next } from "./release.mjs";

describe("the next version", () => {
  it("raises the kind of release asked for, the parts after it back to zero", () => {
    expect(next("0.1.0", "minor")).toBe("0.2.0");
    expect(next("0.2.3", "patch")).toBe("0.2.4");
    expect(next("0.9.4", "major")).toBe("1.0.0");
    expect(next("1.4.2", "minor")).toBe("1.5.0");
  });

  it("refuses no kind, a made-up one, or a version it can't read", () => {
    expect(() => next("0.1.0", undefined)).toThrow("patch, minor or major");
    expect(() => next("0.1.0", "huge")).toThrow("patch, minor or major");
    expect(() => next("1.0.0-beta.1", "patch")).toThrow("isn't a plain");
  });
});
