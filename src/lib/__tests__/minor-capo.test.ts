import { describe, expect, it } from "vitest";
import {
  capoShapeKey,
  chordProKeyTag,
  keyChoices,
  keyChords,
  keyName,
  normaliseKeyTag,
  parseKeyTag,
  transposeLyrics,
} from "../chords";

// Minor keys are stored as their relative major plus a minor flag, so every
// existing transpose and number keeps working; only the key's name changes.
describe("minor keys", () => {
  it("names a key by its mode, spelled like the song's chords", () => {
    expect(keyName("C")).toBe("C");
    expect(keyName("C", true)).toBe("Am");
    expect(keyName("G", true)).toBe("Em");
    expect(keyName("F", true)).toBe("Dm");
    expect(keyName("Bb", true)).toBe("Gm");
    expect(keyName("Eb", true)).toBe("Cm");
    expect(keyName("Db", true)).toBe("Bbm");
    expect(keyName("F#", true)).toBe("D#m");
  });

  it("offers the twelve keys of a mode, each stored as its major", () => {
    const minors = keyChoices(true);
    expect(minors).toHaveLength(12);
    expect(minors[0]).toEqual({ key: "C", name: "Am" });
    expect(minors.find((c) => c.name === "Bm")?.key).toBe("D");
    expect(keyChoices().map((c) => c.name)).toEqual(keyChoices().map((c) => c.key));
  });

  it("reads minor tags with their mode", () => {
    expect(parseKeyTag("Am")).toEqual({ key: "C", minor: true });
    expect(parseKeyTag("F# minor")).toEqual({ key: "A", minor: true });
    expect(parseKeyTag("e min")).toEqual({ key: "G", minor: true });
    expect(parseKeyTag("Eb")).toEqual({ key: "Eb", minor: false });
    expect(parseKeyTag("C major")).toEqual({ key: "C", minor: false });
    expect(parseKeyTag("H")).toBeNull();
    // The stored key alone, as before.
    expect(normaliseKeyTag("Em")).toBe("G");
  });

  it("reads a ChordPro file's minor key", () => {
    expect(chordProKeyTag("{key: Bm}\n[Bm]Hello")).toEqual({ key: "D", minor: true });
    expect(chordProKeyTag("[G]No key here")).toBeNull();
  });

  it("starts a minor song's chord palette on its tonic", () => {
    expect(keyChords("C")).toEqual(["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
    expect(keyChords("C", true)).toEqual(["Am", "Bdim", "C", "Dm", "Em", "F", "G"]);
  });

  it("transposes a minor song by its relative major", () => {
    // A minor to B minor: stored C to D.
    expect(transposeLyrics("(Am)Hello (F)there (E7)friend", "C", "D")).toBe(
      "(Bm)Hello (G)there (F#7)friend",
    );
  });
});

describe("capo", () => {
  it("plays shapes a fret lower per fret of capo", () => {
    expect(capoShapeKey("Eb", 3)).toBe("C");
    expect(capoShapeKey("A", 2)).toBe("G");
    expect(capoShapeKey("Bb", 1)).toBe("A");
    expect(capoShapeKey("C", 5)).toBe("G");
    expect(capoShapeKey("G", 0)).toBe("G");
  });

  it("names a minor song's shapes as minor", () => {
    // C minor (stored Eb) with a capo on 3 plays A minor shapes.
    expect(keyName(capoShapeKey("Eb", 3), true)).toBe("Am");
  });

  it("draws the chords in the shapes", () => {
    // Written in G, sounding in Bb, capo 3: G shapes again.
    const shapes = capoShapeKey("Bb", 3);
    expect(transposeLyrics("(G)Bless the (D)Lord", "G", shapes)).toBe("(G)Bless the (D)Lord");
    // Written in G, sounding in Eb, capo 1: D shapes.
    expect(transposeLyrics("(G)Bless the (D)Lord", "G", capoShapeKey("Eb", 1))).toBe(
      "(D)Bless the (A)Lord",
    );
  });
});
