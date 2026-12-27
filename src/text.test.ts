import { describe, expect, it } from "vitest";
import {
  levelShown,
  interrupts,
  saidSince,
  namesFixed,
  firstClause,
  sentencesIn,
  spokenText,
  unfinished,
  wholeAnswer,
  closing,
  madeUp,
} from "./text.ts";

describe("a conversation's words", () => {
  it("cuts a reply into whole sentences as it is written, keeping the unfinished end", () => {
    expect(sentencesIn("It's for founders. And product peo")).toEqual({
      whole: ["It's for founders."],
      rest: "And product peo",
    });
    expect(sentencesIn("Still writing")).toEqual({ whole: [], rest: "Still writing" });
    expect(sentencesIn("One. Two! Three? ").whole).toEqual(["One.", "Two!", "Three?"]);
  });

  it("says a reply's first clause before its sentence ends, once it is long enough", () => {
    expect(firstClause("I moved the launch plan under Marketing, and mar")).toEqual({
      clause: "I moved the launch plan under Marketing,",
      rest: "and mar",
    });
    // Too short to say alone: the next break is the one.
    expect(firstClause("Sure, here is what I found: two")?.clause).toBe(
      "Sure, here is what I found:",
    );
    // The word after the break hasn't begun, or it's a number's comma.
    expect(firstClause("I moved the launch plan under Marketing,")).toBeNull();
    expect(firstClause("It costs about 1,000 dollars a")).toBeNull();
  });

  it("starts a long first sentence at a short comma, or before a joining word", () => {
    expect(firstClause("I'm sorry, I can't fact-check")).toEqual({
      clause: "I'm sorry,",
      rest: "I can't fact-check",
    });
    const long = "The plan has three open risks that nobody owns yet";
    expect(firstClause(`${long} because the`)).toEqual({ clause: long, rest: "because the" });
    expect(firstClause(`${long} so they wait`)?.clause).toBe(long);
    // The earlier break is the one.
    expect(firstClause(`On Monday, ${long} because the`)?.clause).toBe("On Monday,");
    // The word after it hasn't begun; too few words before it; no clause of its own.
    expect(firstClause(`${long} because`)).toBeNull();
    expect(firstClause("It moved because the team did")).toBeNull();
    expect(firstClause("I think that this one is really not so good after all")).toBeNull();
    expect(firstClause("As far as I can see it is nothing but a small delay")).toBeNull();
  });

  it("speaks a reply's words, not its Markdown, code or emoji", () => {
    expect(spokenText("Assets ⇉ and the cut ✋ ◐")).toBe("Assets and the cut");
    expect(spokenText("**Done.** See [the doc](https://x.y) 🎉\n```js\nconst a = 1\n```")).toBe(
      "Done. See the doc",
    );
  });

  it("is interrupted by the person's own words, never by its own or by a backchannel", () => {
    const reply =
      "There are six risks on the map. The biggest is the build slipping past the freeze.";
    expect(interrupts("okay", reply)).toBe(false);
    expect(interrupts("mm yeah right", reply)).toBe(false);
    // The reply leaking back into the microphone.
    expect(interrupts("the biggest is the build slipping", reply)).toBe(false);
    expect(interrupts("wait, go back to pricing", reply)).toBe(true);
    // One stray word of their own is not enough.
    expect(interrupts("okay pricing", reply)).toBe(false);
    // Unless it is one that stops things by itself.
    expect(interrupts("stop", reply)).toBe(true);
    expect(interrupts("okay wait", reply)).toBe(true);
    // "It" is a word of theirs like any other: "fold it" is two.
    expect(interrupts("Fold it.", reply)).toBe(true);
    // "Got it" and "understood" are listening, not stopping: the reply goes on (it had stopped).
    const withIt = "It moved under Marketing, and it is marked high priority.";
    expect(interrupts("Okay, got it.", withIt)).toBe(false);
    expect(interrupts("Understood.", withIt)).toBe(false);
    // "That's enough" still stops it.
    expect(interrupts("That's enough, thanks.", withIt)).toBe(true);
  });

  it("hears the reply's echo only in what it said in the last seconds", () => {
    // Two sentences: the first said from 0 to 4 s, the second from 4 s on, still being said.
    const sentences = [
      { text: "First is scope, where you ask what's in and out.", from: 0, to: 4000 },
      { text: "Second is the proposed design.", from: 4000, to: 6000 },
    ];
    expect(saidSince(sentences, 0)).toBe(
      "First is scope, where you ask what's in and out. Second is the proposed design.",
    );
    // From 2 s: the first sentence's second half, by how far into it each word ends.
    expect(saidSince(sentences, 2000)).toBe(
      "you ask what's in and out. Second is the proposed design.",
    );
    expect(saidSince(sentences, 4500)).toBe("is the proposed design.");
    expect(saidSince(sentences, 7000)).toBe("");
    // A question about what was said a while ago is the person's own words, so it stops the reply.
    const scope = "what's in the scope?";
    expect(interrupts(scope, sentences.map((s) => s.text).join(" "))).toBe(false);
    expect(interrupts(scope, saidSince(sentences, 4500))).toBe(true);
  });

  it("goes on through what people say while listening, however many words, in any language", () => {
    const reply = "The launch has two risks. The first is the waitlist email, out on Monday.";
    for (const line of [
      "Mm-hmm.",
      "Uh-huh.",
      "I see.",
      "Oh, I see.",
      "Yeah, sounds good.",
      "That's true.",
      "Fair enough.",
      "Of course.",
      "Makes sense.",
      "Sí, claro.",
      "Oui, d'accord.",
      "Ja, genau.",
      "Va bene.",
      "Tá bom.",
    ])
      expect(interrupts(line, reply), line).toBe(false);
    // A listening word with words of their own is theirs: it stops.
    expect(interrupts("Yeah, but what about engineering?", reply)).toBe(true);
    expect(interrupts("I see, go back to pricing.", reply)).toBe(true);
    expect(interrupts("No.", reply)).toBe(true);
    // An app's own: "roger that" goes on where it says so.
    expect(interrupts("Roger that.", reply)).toBe(true);
    expect(interrupts("Roger that.", reply, { backchannels: ["roger that", "roger"] })).toBe(false);
  });

  it("puts a misheard box name right from the map, and leaves ordinary words alone", () => {
    const names = ["Waitlist email", "Direct outreach", "Launch day", "Goal", "Risks"];
    expect(namesFixed("Tell me more about weightless d-mail", names)).toBe(
      "Tell me more about Waitlist email",
    );
    expect(namesFixed("Tell me more about Wagless Dmail.", names)).toBe(
      "Tell me more about Waitlist email.",
    );
    // As it was really misheard (2026-12-08).
    expect(namesFixed("Can you plan out the actions for weightless to humail?", names)).toBe(
      "Can you plan out the actions for Waitlist email?",
    );
    // Heard right, or nothing like a name: untouched.
    expect(namesFixed("plan the waitlist email", names)).toBe("plan the waitlist email");
    expect(namesFixed("what should we do about pricing today", names)).toBe(
      "what should we do about pricing today",
    );
    // A short name is never guessed at: "goal" and "gold" are both words.
    expect(namesFixed("go for gold", names)).toBe("go for gold");
  });

  it("knows a line that stops mid-thought from one that is done", () => {
    expect(unfinished("Tell me more about")).toBe(true);
    expect(unfinished("Zoom in")).toBe(false);
    expect(unfinished("Carry on.")).toBe(false);
    expect(unfinished("Expand this")).toBe(false);
    expect(unfinished("Undo that.")).toBe(false);
    expect(unfinished("I was thinking about the launch and that")).toBe(true);
    expect(unfinished("Put the note in")).toBe(true);
    expect(unfinished("to")).toBe(true);
    expect(unfinished("Tell me more about the beta launch.")).toBe(false);
    expect(unfinished("Yes")).toBe(false);
  });
});

describe("a short, whole answer", () => {
  it.each(["No.", "Yes.", "Not yet.", "No, not yet.", "Yes, go ahead.", "That's true.", "Hello?"])(
    "is: %s",
    (line) => expect(wholeAnswer(line)).toBe(true),
  );
  it.each([
    // The start of a longer line, as hearing ends it.
    ...["Tell me.", "Rename.", "Yes, I meant.", "Can you.", "I don't.", "No, and.", "Well, the"],
    // Still thinking, or trailing off.
    ...["Um.", "No, um.", "Tell me hmm.", "No..."],
    // A number read out in pieces.
    ...["Four four seven one.", "447.", "Yes, two."],
    // More than four words.
    "Yes, yes, yes, yes, yes.",
    // A hearing that gives no marks, and other languages: waited on as before.
    ...["No", "yes go ahead", "Oui, d'accord.", "Ja, genau.", "No, gracias.", "Nein."],
    ...["", "."],
  ])("isn't: %s", (line) => expect(wholeAnswer(line)).toBe(false));
});

describe("words made up from noise", () => {
  it("knows the lines hearing invents in a murmur, and no real request", () => {
    expect(madeUp("Thank you.")).toBe(true);
    expect(madeUp("Okay.")).toBe(true);
    expect(madeUp("Thanks for watching!")).toBe(true);
    expect(madeUp("Okay, delete pricing.")).toBe(false);
    expect(madeUp("Yes.")).toBe(false);
    expect(closing("Done.")).toBe(true);
    expect(closing(" OK")).toBe(true);
    expect(closing("Done, but the call is still blocked.")).toBe(false);
    expect(closing("That box isn't on the map.")).toBe(false);
    expect(interrupts("Thank you.", "Launch day has four tasks.")).toBe(false);
    expect(interrupts("Thank you, now zoom out.", "Launch day has four tasks.")).toBe(true);
  });
});

describe("the mic's level on the meter", () => {
  it("moves only when the scaled level changes enough, so quiet ticks change nothing", () => {
    expect(levelShown(0.01, 0)).toBe(0.06);
    expect(levelShown(0.01, 0.06)).toBeNull();
    expect(levelShown(0.012, 0.06)).toBeNull();
    expect(levelShown(0.5, 0.06)).toBe(1);
    expect(levelShown(0, 0.06)).toBe(0);
  });
});

describe("text made to be slow to read", () => {
  it.each([
    ["links never closed", () => spokenText("[a".repeat(100_000))],
    ["links with no address", () => spokenText("[a](".repeat(50_000))],
    [
      "a name with marks in it",
      () => namesFixed(`waitlistemal${"!".repeat(200_000)}b`, ["Waitlist email"]),
    ],
    ["a closing word of spaces", () => closing(`${" ".repeat(200_000)}x`)],
  ])("%s: read at once", (_, read) => {
    const from = Date.now();
    read();
    expect(Date.now() - from).toBeLessThan(1000);
  });

  it("still says a link's words, and keeps a fixed name's closing marks", () => {
    expect(spokenText("See [the plan](https://a.b/c) and [1], [x](y).")).toBe(
      "See the plan and [1], x.",
    );
    expect(namesFixed("open the weightless d-mail?!", ["Waitlist email"])).toBe(
      "open the Waitlist email?!",
    );
  });
});
