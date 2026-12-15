import { describe, expect, it } from "vitest";
import {
  centeredTabScroll,
  loadSongChoices,
  phoneQrColors,
  phoneQrUrl,
  phoneSetHasChords,
  saveSongChoices,
  SONG_CHOICES_MAX,
  type PhoneSet,
} from "@/lib/phone-viewer";

describe("phoneSetHasChords", () => {
  const song = (chords?: PhoneSet["chords"], lines = ["(G)Amazing (C)grace"]): PhoneSet =>
    ({
      id: "s1",
      title: "Song",
      type: "song",
      slides: [{ id: "a", lines }],
      chords,
    }) as PhoneSet;
  it("shows chords when the song's Chords switch is on", () => {
    expect(phoneSetHasChords(song({ key: "G", display: "letters" }))).toBe(true);
  });
  it("hides them when the song's Chords switch is off", () => {
    expect(phoneSetHasChords(song({ key: "G", display: "letters", hidden: true }))).toBe(false);
  });
  it("hides them when chords were never switched on", () => {
    expect(phoneSetHasChords(song(undefined))).toBe(false);
  });
  it("needs chord rows in the lyrics", () => {
    expect(phoneSetHasChords(song({ key: "G", display: "letters" }, ["Amazing grace"]))).toBe(
      false,
    );
  });
});

describe("phoneQrUrl", () => {
  it("keeps the /g link and drops query and hash", () => {
    expect(phoneQrUrl("https://phytoexp.live/g/grace-hk?x=1#top")).toBe(
      "https://phytoexp.live/g/grace-hk",
    );
  });
  it("leaves a clean link as is", () => {
    expect(phoneQrUrl("https://phyto.live/g/abc123")).toBe("https://phyto.live/g/abc123");
  });
});

describe("phoneQrColors", () => {
  it("dark: off-white dots on black", () => {
    expect(phoneQrColors(true)).toEqual({ fg: "#F5EFEF", bg: "#000000" });
  });
  it("light: ink dots on white", () => {
    expect(phoneQrColors(false)).toEqual({ fg: "#212121", bg: "#ffffff" });
  });
});

describe("centeredTabScroll", () => {
  // Strip 300 wide, content 1000 wide (max scroll 700).
  it("centres a middle tab in the strip", () => {
    // Tab at 500..600: centre 550, minus half the strip (150) = 400.
    expect(centeredTabScroll(500, 100, 300, 1000)).toBe(400);
  });
  it("first tabs stay at the start", () => {
    expect(centeredTabScroll(0, 100, 300, 1000)).toBe(0);
    expect(centeredTabScroll(80, 100, 300, 1000)).toBe(0);
  });
  it("last tabs stop at the end", () => {
    expect(centeredTabScroll(900, 100, 300, 1000)).toBe(700);
  });
  it("no scrolling when every tab fits", () => {
    expect(centeredTabScroll(200, 100, 300, 280)).toBe(0);
  });
});

describe("a musician's saved song choices", () => {
  it("stamps only the songs that changed, and keeps the rest", () => {
    saveSongChoices({ a: { key: "A" }, b: { capo: 2 } }, 100);
    saveSongChoices({ a: { key: "A" }, b: { capo: 3 } }, 200);
    expect(loadSongChoices()).toEqual({ a: { key: "A", at: 100 }, b: { capo: 3, at: 200 } });
    saveSongChoices({ c: { display: "numbers" } }, 300);
    expect(Object.keys(loadSongChoices()).sort()).toEqual(["a", "b", "c"]);
  });

  it("forgets the longest unchanged past the limit", () => {
    const many = Object.fromEntries(
      Array.from({ length: SONG_CHOICES_MAX }, (_, i) => [`s${i}`, { key: "G" }]),
    );
    saveSongChoices(many, 1);
    saveSongChoices({ s0: { key: "A" }, new: { key: "D" } }, 2);
    const kept = loadSongChoices();
    expect(Object.keys(kept)).toHaveLength(SONG_CHOICES_MAX);
    expect(kept.s0.key).toBe("A");
    expect(kept.new.key).toBe("D");
  });

  it("keeps only the choices given, and forgets a song with none left", () => {
    saveSongChoices({ a: { key: undefined, display: undefined, capo: 2 } }, 100);
    expect(loadSongChoices()).toEqual({ a: { capo: 2, at: 100 } });
    saveSongChoices({ a: { capo: undefined }, b: { key: "D" } }, 200);
    expect(loadSongChoices()).toEqual({ b: { key: "D", at: 200 } });
  });

  it("drops the first copy, which kept a key the musician never chose", () => {
    localStorage.setItem("phyto-band-songs", JSON.stringify({ a: { key: "G", at: 1 } }));
    expect(loadSongChoices()).toEqual({});
    expect(localStorage.getItem("phyto-band-songs")).toBeNull();
  });

  it("starts empty when the saved copy is unreadable", () => {
    localStorage.setItem("phyto-band-songs-2", "not json");
    expect(loadSongChoices()).toEqual({});
  });
});
