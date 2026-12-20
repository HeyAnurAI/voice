import { describe, expect, it } from "vitest";
import { localCommand } from "./local.ts";

describe("what is said to the voice session itself", () => {
  it("reads the ways out and the ways back, with the small words around them", () => {
    expect(localCommand("Say that again?")).toBe("repeat");
    expect(localCommand("Sorry, what?")).toBe("repeat");
    expect(localCommand("Okay, never mind.")).toBe("quiet");
    expect(localCommand("Stop.")).toBe("quiet");
    expect(localCommand("Wait, stop.")).toBe("quiet");
    expect(localCommand("Okay, got it.")).toBe("quiet");
    expect(localCommand("Okay, I got it, thanks.")).toBe("quiet");
    expect(localCommand("Got it, now move it under Marketing")).toBeNull();
    expect(localCommand("Wait for the run sheet.")).toBe(null);
    expect(localCommand("Stop listening, please")).toBe("mic-off");
    expect(localCommand("Give me a minute.")).toBe("mic-off");
    expect(localCommand("Goodbye!")).toBe("end");
    expect(localCommand("That’s all for now, thanks.")).toBe("end");
  });

  it("leaves anything that says more for the map and its agent", () => {
    expect(localCommand("Stop the launch email run")).toBeNull();
    expect(localCommand("Cancel the load test")).toBeNull();
    expect(localCommand("Repeat the plan for pricing")).toBeNull();
    expect(localCommand("Nothing is under risks yet")).toBeNull();
    expect(localCommand("Say goodbye to the old pricing")).toBeNull();
    expect(localCommand("")).toBeNull();
    expect(localCommand("Okay.")).toBeNull();
  });

  it("takes the assistant's name around a command, only when it has one", () => {
    expect(localCommand("Okay Anur, never mind", "Anur")).toBe("quiet");
    expect(localCommand("Goodbye, Anur.", "Anur")).toBe("end");
    expect(localCommand("Okay Anur, never mind")).toBeNull();
  });
});
