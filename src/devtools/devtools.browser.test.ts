import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Conversation } from "../conversation.ts";
import type { Agent, ConversationEvent } from "../types.ts";
import { mountDevtools, type Devtools } from "./index.ts";
import { TAG, type DevtoolsElement } from "./panel.ts";
import { isRecording } from "./timeline.ts";

/** A WAV of `seconds` of silence: what the fake engine says every line as. */
function quiet(seconds = 0.05): ArrayBuffer {
  const samples = Math.round(16_000 * seconds);
  const wav = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) wav.setUint8(at + i, s.charCodeAt(i));
  };
  text(0, "RIFF");
  wav.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVEfmt ");
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, 1, true);
  wav.setUint32(24, 16_000, true);
  wav.setUint32(28, 32_000, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  text(36, "data");
  wav.setUint32(40, samples * 2, true);
  return wav.buffer;
}

const until = async (ok: () => boolean, ms = 5000) => {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error("Timed out waiting.");
    await new Promise((r) => setTimeout(r, 20));
  }
};

let open: Conversation | null = null;
let tools: Devtools | null = null;
beforeEach(() => localStorage.clear());
afterEach(() => {
  tools?.unmount();
  tools = null;
  open?.stop();
  open = null;
  document.head.querySelector("style[data-app]")?.remove();
});

function talk(agent: Agent): Conversation {
  const conv = new Conversation({
    engine: { hear: () => Promise.resolve(""), speak: () => Promise.resolve(quiet()) },
    agent,
    fillers: false,
  });
  open = conv;
  return conv;
}

const panel = () => document.querySelector(TAG) as DevtoolsElement;
const shadow = () => panel().shadowRoot as ShadowRoot;
const $ = (css: string) => shadow().querySelector<HTMLElement>(css);
const $$ = (css: string) => [...shadow().querySelectorAll<HTMLElement>(css)];
const text = (css: string) => $$(css).map((e) => e.textContent ?? "");

const planner: Agent = async function* () {
  yield { kind: "step", label: "Moving an event" };
  await new Promise((r) => setTimeout(r, 30));
  yield "Done. I moved it to five.";
};

describe("the devtools panel", () => {
  it("shows a turn as it happens: what was heard, the steps, the reply and its waterfall", async () => {
    const conv = talk(planner);
    tools = mountDevtools(conv);
    await until(() => $(".empty") !== null);
    expect($(".empty")?.textContent).toContain("Each turn shows here");

    await conv.start();
    await conv.send("Move the call to five.");
    await until(() => text(".row .ms").some((t) => /^\d\.\d\d s$/.test(t)));
    await until(() => conv.get().phase === "listening");

    expect(text(".row .said > span:first-child")).toEqual(["Move the call to five."]);
    expect(text(".row .chip")).toContain("typed");
    expect(text(".steps span:first-child")).toEqual(["Moving an event"]);
    expect(text(".steps span:last-child")[0]).toMatch(/after asking$/);
    await until(() => text(".line span").includes("Done. I moved it to five."));
    // The newest turn is open, with each stage of its time; a typed line has no pause. Handing
    // the line over shows only when it took 50 ms or more, as on a slow machine.
    expect(text(".stage span:first-child").filter((s) => s !== "To the agent")).toEqual([
      "Hearing",
      "Agent",
      "Voice",
    ]);
    expect($(".tick.step")).not.toBeNull();
    expect(text(".sum b")[0]).toBe("1");
    expect(text(".sum b")[1]).toMatch(/s$/);
  });

  it("shows a command without a time, and keeps it out of the median", async () => {
    const conv = talk(() => "Sure.");
    tools = mountDevtools(conv);
    await conv.start();
    await conv.send("Never mind.");
    await until(() => $$(".row").length === 1);
    expect(text(".row .chip")).toContain("never mind");
    expect(text(".row .ms")).toEqual(["–"]);
    expect(text(".why").join(" ")).toContain("nothing to say back");
    expect(text(".sum b").slice(0, 2)).toEqual(["1", "–"]);
  });

  it("opens and closes rows by click and by keyboard", async () => {
    const conv = talk(() => "Fine.");
    tools = mountDevtools(conv);
    await conv.start();
    await conv.send("One.");
    await until(() => conv.get().phase === "listening" && conv.get().messages.length === 2);
    await conv.send("Two.");
    await until(() => $$(".row").length === 2);
    expect($$(".turn.open")).toHaveLength(1);
    $$(".row")[0]?.click();
    await until(() => $$(".turn.open").length === 2);
    $$(".row")[0]?.focus();
    $$(".row")[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(shadow().activeElement).toBe($$(".row")[1]);
  });

  it("closes to a pill on × or Esc, opens on the pill, and remembers which", async () => {
    tools = mountDevtools(talk(() => "Hi."));
    await until(() => $(".dt") !== null && !$(".dt")?.hidden);
    $('[title="Close (Esc)"]')?.click();
    expect($(".dt")?.hidden).toBe(true);
    expect($(".pill")?.hidden).toBe(false);
    expect($(".pill")?.textContent).toContain("0 turns");
    expect(JSON.parse(localStorage.getItem("heyanurai-voice/devtools") ?? "{}")).toMatchObject({
      open: false,
    });
    tools.unmount();

    // Remembered closed; `open` says otherwise.
    tools = mountDevtools(talk(() => "Hi."));
    await until(() => $(".pill") !== null);
    expect($(".dt")?.hidden).toBe(true);
    tools.unmount();
    tools = mountDevtools(
      talk(() => "Hi."),
      { open: true },
    );
    await until(() => $(".dt")?.hidden === false);
    $(".pill")?.click();
    $(".dt")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect($(".dt")?.hidden).toBe(true);
    $(".pill")?.click();
    expect($(".dt")?.hidden).toBe(false);
  });

  it("keeps its look to itself, and the app's off it", async () => {
    const style = Object.assign(document.createElement("style"), {
      textContent: "button { background: rgb(255, 0, 0) !important; } .row { display: none; }",
    });
    style.dataset.app = "";
    document.head.append(style);
    tools = mountDevtools(
      talk(() => "Hi."),
      { position: "bottom-left" },
    );
    await until(() => $(".ibtn") !== null);
    expect(getComputedStyle($(".ibtn") as HTMLElement).backgroundColor).not.toBe("rgb(255, 0, 0)");
    expect(getComputedStyle(panel()).position).toBe("fixed");
    expect(getComputedStyle(panel()).left).toBe("16px");
    // The panel's styles don't reach the page.
    const row = Object.assign(document.createElement("div"), { className: "dt" });
    document.body.append(row);
    expect(getComputedStyle(row).position).not.toBe("relative");
    row.remove();
  });

  it("exports the conversation as JSON, and opens one back", async () => {
    const conv = talk(planner);
    tools = mountDevtools(conv);
    await conv.start();
    await conv.send("Move the call.");
    await until(() => conv.get().phase === "listening" && conv.get().messages.length === 2);
    const saved = JSON.parse(JSON.stringify(tools)) as unknown;
    expect(isRecording(saved)).toBe(true);
    // An agent driving the page reads the same from the element.
    expect(JSON.parse(JSON.stringify(document.querySelector(TAG)))).toMatchObject({
      turns: [{ heard: "Move the call." }],
    });
    expect(saved).toMatchObject({
      turns: [{ heard: "Move the call.", steps: [{ text: "Moving an event" }] }],
      summary: { turns: 1 },
    });

    tools.unmount();
    open?.stop();
    tools = mountDevtools(talk(() => "Hi."));
    panel().open("voice-1.json", saved);
    await until(() => $(".banner")?.hidden === false);
    expect($(".banner")?.textContent).toContain("voice-1.json");
    expect(text(".row .said > span:first-child")).toEqual(["Move the call."]);
    expect($(".phase")?.textContent).toBe("Saved");
    ($$(".banner button")[0] as HTMLButtonElement).click();
    expect($$(".row")).toHaveLength(0);

    panel().open("notes.json", { hello: "world" });
    expect($(".banner")?.textContent).toContain("isn't a conversation saved from here");
    // A file that looks like one but isn't whole is refused, and the panel goes on.
    panel().open("bad.json", { ...(saved as object), turns: [{ n: 1, heard: "x" }] });
    expect($(".banner")?.textContent).toContain("bad.json isn't a conversation");
    ($(".banner button") as HTMLButtonElement).click();
    expect($(".banner")?.hidden).toBe(true);
    expect($(".phase")?.textContent).not.toBe("Saved");
  });

  it("closes a turn whose reply made no sound, with no time", async () => {
    const conv = talk(() => "Hi there.");
    conv.setMuted(true);
    tools = mountDevtools(conv);
    await conv.start();
    await conv.send("Hello.");
    await until(() => text(".why").some((t) => t.includes("No sound came")));
    expect(text(".row .ms")).toEqual(["–"]);
    expect(tools.toJSON().turns[0]).toMatchObject({ done: true });
  });

  it("stops following when taken off the page, and follows again when put back", async () => {
    const conv = talk(() => "Hi.");
    const box = document.createElement("div");
    document.body.append(box);
    tools = mountDevtools(conv, { container: box });
    await conv.start();
    box.replaceWith();
    await conv.send("Unseen.");
    await until(() => conv.get().phase === "listening" && conv.get().messages.length === 2);
    expect(tools.toJSON().turns).toHaveLength(0);
    document.body.append(box);
    await conv.send("Seen.");
    await until(() => tools?.toJSON().turns.length === 1);
    expect(tools.toJSON().turns[0]?.heard).toBe("Seen.");
    tools.unmount();
    box.replaceWith();
  });

  it("takes the place of a panel already mounted for the same conversation", () => {
    const conv = talk(() => "Hi.");
    const first = mountDevtools(conv);
    tools = mountDevtools(conv);
    expect(document.querySelectorAll(TAG)).toHaveLength(1);
    first.unmount();
    expect(document.querySelectorAll(TAG)).toHaveLength(1);
  });

  it("keeps text being selected in it while the conversation goes on", async () => {
    const conv = talk(() => "Hello there, friend.");
    tools = mountDevtools(conv);
    await conv.start();
    await conv.send("Hi.");
    await until(() => text(".line span").includes("Hello there, friend."));
    await until(() => conv.get().phase === "listening");
    const reply = $$(".line span").find((e) => e.textContent === "Hello there, friend.");
    const words = reply?.firstChild as Text;
    document.getSelection()?.setBaseAndExtent(words, 0, words, 5);
    await conv.send("Again.");
    await until(() => conv.get().messages.length === 4);
    await new Promise((r) => setTimeout(r, 500));
    expect(words.isConnected).toBe(true);
    document.getSelection()?.removeAllRanges();
    await until(() => $$(".row").length === 2);
  });

  it("shows the turns from before it came, without their waterfall", async () => {
    const conv = talk(() => "Hello there.");
    await conv.start();
    await conv.send("Hi.");
    await until(() => conv.get().phase === "listening" && conv.get().messages.length === 2);
    tools = mountDevtools(conv);
    await until(() => $$(".row").length === 1);
    expect(text(".row .chip")).toContain("earlier");
    expect(text(".line span")).toContain("Hello there.");
    expect($(".stage")).toBeNull();
  });

  it("stops following the conversation once unmounted", async () => {
    const conv = talk(() => "Hi.");
    const handle = mountDevtools(conv);
    await conv.start();
    handle.unmount();
    expect(document.querySelector(TAG)).toBeNull();
    await conv.send("Hello.");
    await until(() => conv.get().messages.length === 2);
    expect(handle.toJSON().turns).toHaveLength(0);
  });
});

describe("a conversation's events, for something added later", () => {
  it("tells each listener until it stops, and a listener that throws stops nothing", async () => {
    const conv = talk(() => "Hi.");
    const seen: ConversationEvent["kind"][] = [];
    const stop = conv.onEvent((e) => seen.push(e.kind));
    const stopBad = conv.onEvent(() => {
      throw new Error("A broken panel.");
    });
    const errors = console.error;
    console.error = () => {};
    try {
      await conv.start();
      await conv.send("Hello.");
      await until(() => seen.includes("idle") && conv.get().phase === "listening");
    } finally {
      console.error = errors;
    }
    expect(seen.slice(0, 3)).toEqual(["started", "heard", "asked"]);
    stop();
    stopBad();
    const count = seen.length;
    await conv.send("Again.");
    await until(() => conv.get().messages.length === 4);
    expect(seen).toHaveLength(count);
  });
});
