import { describe, expect, it } from "vitest";
import { parseLeadBySet, withLead } from "@/lib/lead-chords";

describe("withLead", () => {
  it("keeps only what differs from the song", () => {
    let m = withLead({}, "s", { key: "D" }, "G");
    expect(m).toEqual({ s: { key: "D" } });
    m = withLead(m, "s", { capo: 2 }, "G");
    expect(m).toEqual({ s: { key: "D", capo: 2 } });
    // Back to the song's own key, and no capo: the song drops out.
    m = withLead(m, "s", { key: "G" }, "G");
    expect(m).toEqual({ s: { capo: 2 } });
    m = withLead(m, "s", { capo: 0 }, "G");
    expect(m).toEqual({});
  });

  it("leaves other songs alone", () => {
    const m = withLead({ t: { key: "E" } }, "s", { key: "D" }, "G");
    expect(m).toEqual({ t: { key: "E" }, s: { key: "D" } });
  });
});

describe("parseLeadBySet", () => {
  it("drops anything that isn't a key or a capo fret", () => {
    expect(
      parseLeadBySet({
        a: { key: "D", capo: 2 },
        b: { key: "H", capo: 12 },
        c: { capo: 1.5 },
        d: "D",
        e: { key: "Bb" },
      }),
    ).toEqual({ a: { key: "D", capo: 2 }, e: { key: "Bb" } });
    expect(parseLeadBySet(null)).toEqual({});
    expect(parseLeadBySet([1])).toEqual({});
  });
});
