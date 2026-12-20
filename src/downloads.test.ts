import { describe, expect, it } from "vitest";
import type { Download, EngineStatus } from "./catalog.ts";
import { canTalk, failure, timeLeft, totals } from "./downloads.ts";
import { progressLines } from "./node/progress.ts";

const d = (over: Partial<Download>): Download => ({
  role: "hear",
  label: "Moonshine base",
  got: 0,
  total: 63e6,
  state: "waiting",
  ...over,
});
const status = (downloads: Download[], hear = "ready", speak = "getting"): EngineStatus =>
  ({
    on: true,
    progress: 0.3,
    parts: { hear, hearTurn: "getting", speak, detect: "ready", endTurn: "ready" },
    errors: {},
    downloads,
    dir: "/tmp/voice",
  }) as EngineStatus;

describe("the download, as people read it", () => {
  it("says a failed fetch in a few words", () => {
    expect(
      failure("https://huggingface.co/istupakov/x/resolve/36f28a2/encoder-model.int8.onnx: 404"),
    ).toBe("huggingface.co answered 404 for encoder-model.int8.onnx");
    expect(failure("x stopped coming.")).toBe("x stopped coming.");
  });

  it("says how long is left only once it has seen enough", () => {
    expect(timeLeft([{ at: 0, got: 0 }], 100e6)).toBeNull();
    expect(
      timeLeft(
        [
          { at: 0, got: 0 },
          { at: 5000, got: 50e6 },
        ],
        1000e6,
      ),
    ).toBe("about 2 min left");
    expect(
      timeLeft(
        [
          { at: 0, got: 0 },
          { at: 5000, got: 50e6 },
        ],
        100e6,
      ),
    ).toBe("under a minute left");
  });

  it("says whether they can talk, and what is still coming", () => {
    const now = status([
      d({ state: "here", got: 63e6 }),
      d({ role: "speak", label: "Phonon 31M" }),
    ]);
    expect(canTalk(now)).toBe(
      "You can talk now. Replies are shown, and said once Phonon 31M is here.",
    );
    expect(canTalk(status([d({})], "getting"))).toBe("You can talk once Moonshine base is here.");
  });

  it("draws each model's bar, size and state, and a failure's reason", () => {
    const now = status([
      d({ state: "here", got: 63e6 }),
      d({
        role: "hearTurn",
        label: "Parakeet TDT 0.6B",
        got: 140e6,
        total: 670e6,
        state: "getting",
      }),
      d({
        role: "speak",
        label: "Phonon 31M",
        total: 90e6,
        state: "failed",
        error: "https://github.com/a/b/x.tar.gz: 404",
      }),
    ]);
    expect(totals(now.downloads)).toEqual({ got: 203e6, total: 823e6 });
    const lines = progressLines(now, "about 1 min left");
    expect(lines[0]).toBe("Getting the voice models, once: 823 MB into");
    expect(lines.find((l) => l.includes("Moonshine"))).toMatch(
      /hears as you talk\s+█{14}\s+63 MB ✓$/,
    );
    expect(lines.find((l) => l.includes("Parakeet"))).toMatch(/█{3}░{11}\s+140 \/ 670 MB$/);
    expect(lines).toContain("    github.com answered 404 for x.tar.gz");
    expect(lines).toContain("  203 MB of 823 MB · about 1 min left");
  });
});
