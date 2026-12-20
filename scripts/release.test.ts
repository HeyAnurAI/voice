import { describe, expect, it } from "vitest";
import { next, notes, promote } from "./release.mjs";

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

describe("the changelog", () => {
  const log =
    "# Changelog\n\n## Unreleased\n\n### Fixed\n\n- A thing.\n\n## 0.2.0 (2026-12-20)\n\n- Before.\n";

  it("gives the Unreleased section to the new version, with an empty one above", () => {
    const after = promote(log, "0.3.0", "2026-12-21");
    expect(after).toContain("## Unreleased\n\n## 0.3.0 (2026-12-21)\n\n### Fixed\n\n- A thing.");
    expect(notes(after, "0.3.0")).toBe("### Fixed\n\n- A thing.");
    expect(notes(after, "0.2.0")).toBe("- Before.");
  });

  it("refuses a release with nothing under Unreleased, and notes for a version it lacks", () => {
    expect(() => promote("## Unreleased\n\n## 0.2.0 (x)\n", "0.3.0", "d")).toThrow("empty");
    expect(() => notes(log, "9.9.9")).toThrow("no section");
  });
});
