import { describe, expect, it } from "vitest";
import { chartChords, chartLine, chordChartBlocks, liveChartPos } from "../chord-chart";
import type { Slide } from "../types";

// Verse 1 (two slides), Chorus, Verse 2, Bridge.
const slides: Slide[] = [
  { id: "v1a", kind: "lyric", section: "Verse 1", lines: ["(G)Amazing grace"] },
  { id: "v1b", kind: "lyric", section: "Verse 1", lines: ["how (C)sweet the (G)sound"] },
  { id: "c", kind: "lyric", section: "Chorus", lines: ["(D)My chains are gone"] },
  { id: "v2", kind: "lyric", section: "Verse 2", lines: ["(G)Twas grace"] },
  { id: "br", kind: "lyric", section: "Bridge", lines: ["(Em)The earth shall soon"] },
];

const ids = (blocks: ReturnType<typeof chordChartBlocks>) =>
  blocks.map((b) => b.slides.map((s) => `${s.slideId}:${s.occ}`));

describe("chordChartBlocks", () => {
  it("is the written order, one block per section, with labels", () => {
    const blocks = chordChartBlocks(slides);
    expect(blocks.map((b) => b.label)).toEqual(["Verse 1", "Chorus", "Verse 2", "Bridge"]);
    expect(ids(blocks)).toEqual([["v1a:0", "v1b:0"], ["c:0"], ["v2:0"], ["br:0"]]);
  });

  it("plays an arrangement, counting each repeat of a slide", () => {
    const blocks = chordChartBlocks(slides, ["Verse 1#0", "Chorus#0", "Chorus#0", "Bridge#0"]);
    expect(blocks.map((b) => b.label)).toEqual(["Verse 1", "Chorus", "Chorus", "Bridge"]);
    expect(ids(blocks)).toEqual([["v1a:0", "v1b:0"], ["c:0"], ["c:1"], ["br:0"]]);
    // Every play of a section has its own key, for React and the live match.
    expect(new Set(blocks.map((b) => b.entryKey)).size).toBe(4);
  });

  it("drops the sections the leader hid", () => {
    const blocks = chordChartBlocks(slides, undefined, ["Verse 2#0"]);
    expect(blocks.map((b) => b.label)).toEqual(["Verse 1", "Chorus", "Bridge"]);
  });

  it("has no label for lines before any section", () => {
    const blocks = chordChartBlocks([{ id: "a", kind: "lyric", lines: ["(C)Hi"] }]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].label).toBeNull();
  });
});

describe("liveChartPos", () => {
  const blocks = chordChartBlocks(slides, ["Chorus#0", "Verse 1#0", "Chorus#0"]);

  it("finds the exact appearance of a repeated slide", () => {
    expect(liveChartPos(blocks, { slideId: "c", occ: 0 })).toEqual([0, 0]);
    expect(liveChartPos(blocks, { slideId: "c", occ: 1 })).toEqual([2, 0]);
    expect(liveChartPos(blocks, { slideId: "v1b", occ: 0 })).toEqual([1, 1]);
  });

  it("falls back to the first appearance when the occurrence isn't there", () => {
    expect(liveChartPos(blocks, { slideId: "c", occ: 5 })).toEqual([0, 0]);
    expect(liveChartPos(blocks, { slideId: "v1a" })).toEqual([1, 0]);
  });

  it("is null when the live slide isn't in this song", () => {
    expect(liveChartPos(blocks, { slideId: "elsewhere" })).toBeNull();
    expect(liveChartPos(blocks, { slideId: null })).toBeNull();
  });
});

describe("chartChords", () => {
  it("uses the song's key and display, or the viewer's own", () => {
    const set = { slides, chords: { key: "G", display: "letters" as const } };
    expect(chartChords(set)).toEqual({ writtenKey: "G", key: "G", display: "letters" });
    expect(chartChords(set, { key: "A", display: "numbers" })).toEqual({
      writtenKey: "G",
      key: "A",
      display: "numbers",
    });
  });

  it("guesses the key when the leader never set one", () => {
    expect(chartChords({ slides })?.writtenKey).toBe("G");
  });

  it("is null with no chords, or chords switched off", () => {
    expect(chartChords({ slides: [{ id: "a", kind: "lyric", lines: ["Just words"] }] })).toBeNull();
    expect(
      chartChords({ slides, chords: { key: "G", display: "letters", hidden: true } }),
    ).toBeNull();
  });
});

describe("chartLine", () => {
  it("moves the chords to the viewer's key", () => {
    const chords = { writtenKey: "G", key: "A", display: "letters" as const };
    expect(chartLine("how (C)sweet the (G)sound", chords)).toBe("how (D)sweet the (A)sound");
  });

  it("leaves the line as written in its own key", () => {
    const chords = { writtenKey: "G", key: "G", display: "letters" as const };
    expect(chartLine("how (C)sweet", chords)).toBe("how (C)sweet");
    expect(chartLine("how (C)sweet", null)).toBe("how (C)sweet");
  });
});
