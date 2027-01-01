import { describe, expect, it } from "vitest";
import { cuts, halfOf, kindOf, mcnemar, metrics, verdict, type Turn } from "./score.ts";

/** "My number is four four… seven one. Thanks." with a pause after "four" and a true end at 6 s. */
const turn: Turn = {
  id: "a",
  cohort: "general",
  duration: 9.5,
  spans: [
    { start: 2, end: 3, label: "hold" },
    { start: 6, end: 9.5, label: "eot" },
  ],
  words: [
    { start: 0.5, end: 0.8, word: "My" },
    { start: 0.8, end: 1.2, word: "number" },
    { start: 1.2, end: 1.4, word: "is" },
    { start: 1.4, end: 1.7, word: "four" },
    { start: 1.7, end: 2, word: "four" },
    { start: 3, end: 3.4, word: "seven" },
    { start: 3.4, end: 3.8, word: "one." },
    { start: 5.5, end: 6, word: "Thanks." },
  ],
};

describe("what a pause follows", () => {
  it.each([
    ["better.", "the end of a sentence"],
    ["um,", "a filler"],
    ["four", "a number or a letter"],
    ["2201", "a number or a letter"],
    ["G,", "a number or a letter"],
    ["about", "a function word"],
    ["I", "a function word"],
    ["Denver,", "a comma"],
    ["booking", "a content word"],
    ["", "nothing said"],
  ])("%s: %s", (word, kind) => expect(kindOf(word)).toBe(kind));
});

describe("what ending a turn did to it", () => {
  it("cut the person off where it ended in a pause, or just after one", () => {
    expect(verdict(2.6, turn)).toMatchObject({
      cut: "in a pause",
      waitS: null,
      pauses: [{ kind: "a number or a letter", seconds: 1, ended: true }],
    });
    // The detector lags the sound: ended a moment into the next words, it was decided in the pause.
    expect(verdict(3.2, turn).cut).toBe("in a pause");
  });

  it("cut the person off where it ended while they spoke", () => {
    expect(verdict(5.7, turn)).toMatchObject({ cut: "while speaking", pauses: [{ ended: false }] });
    // A pause it never reached isn't counted.
    expect(verdict(1.5, turn)).toMatchObject({ cut: "while speaking", pauses: [] });
  });

  it("waited from the true end, where it ended after it", () => {
    const v = verdict(6.4, turn);
    expect(v.cut).toBeNull();
    expect(v.waitS).toBeCloseTo(0.4);
    // A hair before the label's edge is the end too.
    expect(verdict(5.97, turn).cut).toBeNull();
  });

  it("neither cut off nor waited where the turn never ended", () => {
    expect(verdict(null, turn)).toMatchObject({ cut: null, waitS: null, whole: true });
  });

  it("names the half-minute limit where that is what ended a long turn", () => {
    const long: Turn = {
      ...turn,
      spans: [{ start: 40, end: 43, label: "eot" }],
      words: [{ start: 0.5, end: 40, word: "so" }],
    };
    expect(verdict(30.6, long).cut).toBe("by the half-minute limit");
  });

  it("has no true end to wait from where the recording stops mid-thought", () => {
    const open: Turn = { ...turn, spans: [{ start: 2, end: 3, label: "hold" }] };
    expect(verdict(2.5, open)).toMatchObject({ whole: false, cut: "in a pause" });
    expect(verdict(4, open)).toMatchObject({ whole: false, cut: null, waitS: null });
  });
});

describe("a rule's numbers", () => {
  const other: Turn = { ...turn, id: "b", cohort: "accented" };
  const played = [
    { turn, closedS: 6.4 },
    { turn: other, closedS: 2.6 },
  ];

  it("counts whole turns cut off, the wait on the others, and the pauses that ended a turn", () => {
    expect(metrics(played)).toMatchObject({
      "Whole turns cut off": "1/2",
      "… general speakers": "0/1",
      "… accented speakers": "1/1",
      "Whole turns: ended after the true end, mean (ms)": 400,
      "Whole turns waited on over 1.5 s": 0,
      "Pauses mid-turn that ended it": "1/2",
      "… after a number or a letter": "1/2",
      "… after a filler": "0/0",
    });
  });

  it("says which turns were cut off, to set two rules side by side", () => {
    expect([...cuts(played)]).toEqual([
      ["a", false],
      ["b", true],
    ]);
  });
});

describe("the exact McNemar test", () => {
  it("is the chance of a split this uneven", () => {
    expect(mcnemar(0, 0)).toBe(1);
    expect(mcnemar(3, 3)).toBe(1);
    expect(mcnemar(5, 0)).toBeCloseTo(0.0625);
    expect(mcnemar(1, 35)).toBeCloseTo(1.1e-9, 10);
    expect(mcnemar(35, 1)).toBe(mcnemar(1, 35));
  });
});

describe("the two halves", () => {
  it("puts a turn in the same half every time, by its id", () => {
    expect(halfOf("en__875_82__user_turn_007")).toBe(halfOf("en__875_82__user_turn_007"));
    const ids = Array.from({ length: 400 }, (_, i) => `turn-${String(i)}`);
    const tune = ids.filter((id) => halfOf(id) === "tune").length;
    expect(tune).toBeGreaterThan(150);
    expect(tune).toBeLessThan(250);
  });
});
