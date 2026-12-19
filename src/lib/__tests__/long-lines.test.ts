import { describe, expect, it } from "vitest";
import { applyDividers } from "../apply-dividers";
import { hideChords, normaliseChordSheet } from "../chords";
import { breakLongLines } from "../long-lines";

// One unit a character: 40 fits about what a slide does at a large size.
const split = (text: string, max = 40) => breakLongLines(text, (t) => t.length, max).text;

describe("breakLongLines", () => {
  it("breaks at a pause near the middle", () => {
    expect(split("Go tell it on the mountain, over the hills and everywhere;")).toBe(
      "Go tell it on the mountain,\nover the hills and everywhere;",
    );
    // A comma right at the start is no place to break.
    expect(split("Oh, holy night the stars are brightly shining here")).not.toMatch(/^Oh,\n/);
  });

  it("otherwise breaks between phrases, never after a word that leans on the next", () => {
    expect(split("Go tell it on the mountain that Jesus Christ is born.")).toBe(
      "Go tell it on the mountain\nthat Jesus Christ is born.",
    );
    expect(split("While shepherds kept their watching o'er silent flocks by night,")).toBe(
      "While shepherds kept their watching\no'er silent flocks by night,",
    );
    expect(split("Behold throughout the heavens there shone a Holy Light.")).toBe(
      "Behold throughout the heavens\nthere shone a Holy Light.",
    );
    expect(split("Come on ring those bells light the Christmas tree")).toBe(
      "Come on ring those bells\nlight the Christmas tree",
    );
  });

  it("keeps breaking until every part fits", () => {
    const long =
      "Holy holy holy Lord God almighty, early in the morning our song shall rise to thee, " +
      "holy holy holy merciful and mighty";
    const parts = split(long).split("\n");
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(40);
    expect(parts.join(" ")).toBe(long);
  });

  it("sends each chord with its word", () => {
    expect(
      split(
        "(G)Go tell it on the mountain, (D)over the hills and (G)ev(D)ery(C)whe(D)re;\n" +
          "(G)Go tell it on the mountain (C) that Jesus (D7)Christ is (G)born.",
      ),
    ).toBe(
      "(G)Go tell it on the mountain,\n(D)over the hills and (G)ev(D)ery(C)whe(D)re;\n" +
        "(G)Go tell it on the mountain\n(C)that Jesus (D7)Christ is (G)born.",
    );
  });

  it("leaves alone what fits, what can't break, and what isn't a lyric", () => {
    for (const t of [
      "[Chorus]\nJesus is the King\n---\n(G) (D) (Em) (C)\n\nborn for you",
      "Short\r\nlines",
      "Glo------------------------------------------------ria",
      "[Verse 1 with a very long label that is wider than any slide]",
      "G              D                       G               D\nGo tell it on the mountain, over the hills and everywhere;",
    ]) {
      expect(split(t), t).toBe(t);
    }
  });

  it("never breaks inside bold, and changes nothing the second time", () => {
    const once = split("Sing it **loud and clear from every single mountain** top today");
    for (const l of once.split("\n")) expect((l.match(/\*\*/g) ?? []).length % 2).toBe(0);
    const song = split("Go tell it on the mountain, over the hills and everywhere;");
    expect(split(song)).toBe(song);
  });

  it("says which line each new line came from", () => {
    const text = "Short\nGo tell it on the mountain that Jesus Christ is born.\nAmen";
    expect(breakLongLines(text, (t) => t.length, 40).from).toEqual([0, 1, 1, 2]);
  });

  it("counts towards lines per slide once broken", () => {
    const sheet = [
      "[Chorus]",
      "G                           D                  G D  C  D",
      "Go tell it on the mountain, over the hills and everywhere;",
      "G                                     D7        G",
      "Go tell it on the mountain that Jesus Christ is born.",
    ].join("\n");
    expect(hideChords(applyDividers(split(normaliseChordSheet(sheet)), 2))).toBe(
      "[Chorus]\nGo tell it on the mountain,\nover the hills and everywhere;\n---\n" +
        "Go tell it on the mountain\nthat Jesus Christ is born.",
    );
  });
});
