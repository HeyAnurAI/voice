import { describe, expect, it } from "vitest";
import { actsOf, clipOf, headsetsOf, saidOver, typesOf, type Act } from "./ami.ts";

const types = typesOf(`<da-types>
  <da-type nite:id="ami_da_1" name="bck" gloss="Backchannel"/>
  <da-type nite:id="ami_da_4" name="inf" gloss="Inform"/>
</da-types>`);

describe("a speaker's acts", () => {
  const words = `<nite:root>
    <w nite:id="w0" starttime="1.0" endtime="1.2">I&#39;m</w>
    <w nite:id="w1" starttime="1.2" endtime="1.5">here</w>
    <w nite:id="w2" starttime="1.5" endtime="1.5" punc="true">.</w>
    <vocalsound nite:id="w3" starttime="2.0" endtime="2.4" type="laugh"/>
    <w nite:id="w4" starttime="3.0" endtime="3.3">Yeah</w>
  </nite:root>`;
  const acts = `<nite:root>
    <dact nite:id="d1">
      <nite:pointer role="da-aspect" href="da-types.xml#id(ami_da_4)"/>
      <nite:child href="M.A.words.xml#id(w0)..id(w2)"/>
    </dact>
    <dact nite:id="d2">
      <nite:pointer role="da-aspect" href="da-types.xml#id(ami_da_1)"/>
      <nite:child href="M.A.words.xml#id(w4)"/>
    </dact>
    <dact nite:id="d3">
      <nite:pointer role="da-aspect" href="da-types.xml#id(ami_da_4)"/>
      <nite:child href="M.A.words.xml#id(w3)"/>
    </dact>
  </nite:root>`;

  it("are their timed words, without punctuation, by the corpus's type", () => {
    const read = actsOf("M", "A", acts, words, types);
    expect(read.map((a) => [a.kind, a.start, a.end, a.words.map((w) => w.text).join(" ")])).toEqual(
      [
        ["inf", 1, 1.5, "I'm here"],
        ["bck", 3, 3.3, "Yeah"],
      ],
    );
  });
});

/** An act of one word a quarter second long each, from `start`. */
const act = (speaker: string, kind: string, start: number, n: number): Act => ({
  meeting: "M",
  speaker,
  kind,
  start,
  end: start + n * 0.25,
  words: Array.from({ length: n }, (_, i) => ({
    start: start + i * 0.25,
    end: start + (i + 1) * 0.25,
    text: "word",
  })),
});

describe("what is said over another speaker", () => {
  it("is a backchannel inside their act, not one in the open", () => {
    const over = saidOver([act("A", "inf", 0, 20), act("B", "bck", 2, 1), act("B", "bck", 9, 1)]);
    expect(over.map((o) => [o.what, o.start])).toEqual([["backchannel", 2]]);
  });

  it("is an interruption when the other speaker gives way and it goes on", () => {
    // A is cut into at 2 s and stops at 2.5 s; B goes on to 4 s.
    const over = saidOver([act("A", "inf", 0, 10), act("B", "inf", 2, 8)]);
    expect(over.map((o) => [o.what, o.speaker])).toEqual([["interruption", "B"]]);
  });

  it("is not one when the other speaker keeps the floor, or it is too short", () => {
    // A talks on for five seconds more.
    expect(saidOver([act("A", "inf", 0, 28), act("B", "inf", 2, 8)])).toEqual([]);
    expect(saidOver([act("A", "inf", 0, 10), act("B", "inf", 2, 2)])).toEqual([]);
    expect(saidOver([act("A", "inf", 0, 10), act("B", "fra", 2, 8)])).toEqual([]);
  });
});

describe("a clip from the speaker's own headset", () => {
  const rate = 1000;
  /** Ten seconds: the room at one level, the speaker's words at another from 5 s to 6 s. */
  const headset = (room: number, voice: number) =>
    Float32Array.from({ length: 10 * rate }, (_, i) =>
      i >= 5 * rate && i < 6 * rate ? voice : room,
    );
  const over = { ...act("B", "bck", 5, 4), what: "backchannel" as const };

  it("is the words with a tenth of a second either side, when the speaker is clearly loudest", () => {
    const clip = clipOf(over, headset(0.01, 0.2), rate, over.words);
    expect(clip && [clip.from, clip.to]).toEqual([4900, 6100]);
    expect(clip?.overRoomDb).toBeCloseTo(26, 0);
  });

  it("is left out when the room is nearly as loud, or the speaker was never quiet before", () => {
    expect(clipOf(over, headset(0.1, 0.2), rate, over.words)).toBeNull();
    const talking = [{ start: 0, end: 5, text: "on and on" }, ...over.words];
    expect(clipOf(over, headset(0.01, 0.2), rate, talking)).toBeNull();
  });

  it("keeps only an interruption's first four seconds", () => {
    const long = { ...act("B", "inf", 2, 24), what: "interruption" as const };
    const clip = clipOf(long, headset(0.2, 0.2).fill(0.01, 0, 2000), rate, long.words);
    expect(clip?.endS).toBe(6);
    expect(clip?.text.split(" ")).toHaveLength(16);
  });
});

describe("who wears which headset", () => {
  it("is read from the corpus's list of meetings", () => {
    const worn = headsetsOf(`<meetings>
      <meeting nite:id="m1" observation="ES2002a" duration="1242">
        <speaker nite:id="s1" channel="1" nxt_agent="B" global_name="FEE005" role="PM"/>
        <speaker nite:id="s2" channel="0" nxt_agent="A" global_name="MEE006" role="ID"/>
      </meeting>
    </meetings>`);
    expect(worn.get("ES2002a B")).toEqual({ channel: 1, person: "FEE005" });
    expect(worn.get("ES2002a A")).toEqual({ channel: 0, person: "MEE006" });
  });
});
