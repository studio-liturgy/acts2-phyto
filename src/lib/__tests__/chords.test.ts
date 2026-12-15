import { describe, expect, it } from "vitest";
import { applyDividers } from "../apply-dividers";
import {
  boxOffsetLine,
  breakLineAtBoxOffset,
  chordProKey,
  chordProToInline,
  looksLikeChordPro,
  caretAfterLyricEdit,
  caretAfterRowEdit,
  lyricCaretForStoredLine,
  chordRowsToInline,
  clearChordsAtBoxOffset,
  barLineChords,
  cleanSectionLabels,
  chordStreamToInline,
  chordToNumber,
  diatonicChords,
  hideChords,
  inlineToChordRows,
  insertChordAtBoxOffset,
  readChordRows,
  isNumberToken,
  lyricsToNumbers,
  numbersToLyrics,
  numberToChord,
  normaliseKeyTag,
  reapplyChords,
  looksLikeChordStream,
  looksLikeNumberChordStream,
  normaliseChordSheet,
  transposeLyrics,
  guessKey,
  isChordRow,
  looksLikeChordSheet,
  hasChords,
  isChordOnlyLine,
  isInstrumentalSlide,
  isChordToken,
  parseChordLine,
  renderChord,
  stripChords,
  toChordSegments,
  transposeChord,
} from "../chords";

describe("isChordToken", () => {
  it("accepts real chords", () => {
    for (const c of [
      "G",
      "Am",
      "Bb",
      "F#m",
      "C7",
      "Cmaj7",
      "Dsus4",
      "Gadd9",
      "Bdim",
      "Am7b5",
      "G/B",
      "F#m7",
      "Eb",
      "A+",
    ]) {
      expect(isChordToken(c), c).toBe(true);
    }
  });

  // The whole point of the quality whitelist: ordinary parenthetical lyrics
  // must survive as literal text, including ones starting with A-G.
  it("rejects lyric asides", () => {
    for (const t of [
      "Chorus",
      "Bridge",
      "God",
      "Glory",
      "Amazing",
      "Amen",
      "Ah",
      "Ooh",
      "x2",
      "2x",
      "repeat",
      "Guitar solo",
      "Deep",
      "Come",
      "Bass",
      "Fade",
      "",
    ]) {
      expect(isChordToken(t), t).toBe(false);
    }
  });
});

describe("parseChordLine", () => {
  it("anchors chords to the syllable they precede", () => {
    const { text, chords } = parseChordLine("Amazing (G)grace how (C)sweet the sound");
    expect(text).toBe("Amazing grace how sweet the sound");
    expect(chords).toEqual([
      { chord: "G", index: 8 },
      { chord: "C", index: 18 },
    ]);
    expect(text.slice(8, 13)).toBe("grace");
    expect(text.slice(18, 23)).toBe("sweet");
  });

  it("snaps a chord written before a space onto the next word", () => {
    const spaced = parseChordLine("Amazing (G) grace");
    const tight = parseChordLine("Amazing (G)grace");
    expect(spaced).toEqual(tight);
    expect(spaced.text).toBe("Amazing grace");
  });

  it("leaves non-chord parentheses alone", () => {
    const { text, chords } = parseChordLine("How great is our God (x2)");
    expect(text).toBe("How great is our God (x2)");
    expect(chords).toEqual([]);
  });

  it("handles a chord at the start and one past the end", () => {
    const { text, chords } = parseChordLine("(G)Holy is the Lord (D)");
    expect(text).toBe("Holy is the Lord");
    expect(chords).toEqual([
      { chord: "G", index: 0 },
      { chord: "D", index: 16 },
    ]);
    expect(chords[1].index).toBe(text.length);
  });

  it("keeps both chords when two share an anchor", () => {
    const { text, chords } = parseChordLine("(G)(C)sound");
    expect(text).toBe("sound");
    expect(chords).toEqual([
      { chord: "G", index: 0 },
      { chord: "C", index: 0 },
    ]);
  });
});

describe("stripChords", () => {
  it("is what the projector renders", () => {
    expect(stripChords("Amazing (G)grace how (C)sweet the (G)sound")).toBe(
      "Amazing grace how sweet the sound",
    );
  });

  it("collapses the gap a removed chord leaves behind", () => {
    expect(stripChords("Amazing (G) grace")).toBe("Amazing grace");
    expect(stripChords("(G) Amazing grace (D) ")).toBe("Amazing grace");
  });

  it("is a no-op on lines without chords", () => {
    expect(stripChords("Amazing grace how sweet the sound")).toBe(
      "Amazing grace how sweet the sound",
    );
  });
});

describe("isInstrumentalSlide", () => {
  it("is a song slide of nothing but chord lines", () => {
    expect(isInstrumentalSlide({ kind: "lyric", lines: ["(G) (Bm) (G) (Bm)"] })).toBe(true);
    expect(isInstrumentalSlide({ kind: "lyric", lines: ["(G) (C)", " ", "(D)"] })).toBe(true);
  });

  it("is not one once any line has words, or the slide isn't a song's", () => {
    expect(isInstrumentalSlide({ kind: "lyric", lines: ["(G) (C)", "Holy, (D)holy"] })).toBe(false);
    expect(isInstrumentalSlide({ kind: "lyric", lines: [] })).toBe(false);
    expect(isInstrumentalSlide({ kind: "point", lines: ["(G)"] })).toBe(false);
  });
});

describe("isChordOnlyLine", () => {
  it("spots an instrumental line", () => {
    expect(isChordOnlyLine("(G) (C) (D)")).toBe(true);
    expect(isChordOnlyLine("(Em)")).toBe(true);
  });

  it("does not fire on lyrics", () => {
    expect(isChordOnlyLine("Amazing (G)grace")).toBe(false);
    expect(isChordOnlyLine("Amazing grace")).toBe(false);
    expect(isChordOnlyLine("(x2)")).toBe(false);
  });
});

describe("chordToNumber", () => {
  it("numbers the diatonic chords in G", () => {
    const inG = (c: string) => chordToNumber(c, "G");
    expect(inG("G")).toBe("1");
    expect(inG("Am")).toBe("2m");
    expect(inG("Bm")).toBe("3m");
    expect(inG("C")).toBe("4");
    expect(inG("D")).toBe("5");
    expect(inG("Em")).toBe("6m");
    expect(inG("F#dim")).toBe("7dim");
  });

  it("keeps extensions and slash bass notes", () => {
    expect(chordToNumber("G7", "G")).toBe("17");
    expect(chordToNumber("Cmaj7", "G")).toBe("4maj7");
    expect(chordToNumber("G/B", "G")).toBe("1/3");
    expect(chordToNumber("Dsus4", "G")).toBe("5sus4");
  });

  it("marks chords outside the key", () => {
    expect(chordToNumber("Bb", "G")).toBe("b3");
    expect(chordToNumber("F", "G")).toBe("b7");
    expect(chordToNumber("E", "G")).toBe("6");
  });

  it("works in a flat key", () => {
    expect(chordToNumber("Eb", "Eb")).toBe("1");
    expect(chordToNumber("Ab", "Eb")).toBe("4");
    expect(chordToNumber("Cm", "Eb")).toBe("6m");
  });
});

describe("transposeChord", () => {
  it("shifts roots and bass notes together", () => {
    expect(transposeChord("G", "G", "A")).toBe("A");
    expect(transposeChord("C", "G", "A")).toBe("D");
    expect(transposeChord("Em", "G", "A")).toBe("F#m");
    expect(transposeChord("G/B", "G", "A")).toBe("A/C#");
    expect(transposeChord("Cmaj7", "G", "A")).toBe("Dmaj7");
  });

  it("spells flat keys with flats", () => {
    expect(transposeChord("G", "G", "Eb")).toBe("Eb");
    expect(transposeChord("Am", "G", "Eb")).toBe("Fm");
    expect(transposeChord("C", "G", "F")).toBe("Bb");
  });

  it("returns the chord untouched when nothing moves", () => {
    expect(transposeChord("G", "G", "G")).toBe("G");
  });
});

describe("renderChord", () => {
  it("follows the song's display setting", () => {
    expect(renderChord("Am", { key: "G", display: "numbers" })).toBe("2m");
    expect(renderChord("Am", { key: "G", display: "letters" })).toBe("Am");
  });
});

describe("guessKey / hasChords", () => {
  it("guesses from the first chord", () => {
    expect(guessKey("Amazing (G)grace how (C)sweet")).toBe("G");
    expect(guessKey("(A#m)something")).toBe("Bb");
    expect(guessKey("no chords here")).toBe(null);
  });

  it("detects chords anywhere in the lyrics", () => {
    expect(hasChords("line one\nAmazing (G)grace")).toBe(true);
    expect(hasChords("line one (x2)\nline two")).toBe(false);
  });
});

describe("chordRowsToInline", () => {
  it("folds an Ultimate Guitar sheet onto its lyrics", () => {
    const ug = [
      "C",
      "May my prayer like incense rise before You",
      "    Am",
      "The lifting of my hands a sacrifice",
    ].join("\n");
    expect(chordRowsToInline(ug)).toBe(
      [
        "(C)May my prayer like incense rise before You",
        "The (Am)lifting of my hands a sacrifice",
      ].join("\n"),
    );
  });

  it("snaps a chord landing mid-word back onto that word", () => {
    // The G sits at column 32, inside "You|r" — chord-sheet alignment is
    // approximate, so it belongs to "Your".
    const ug = [
      "   Dm                           G",
      "For I know there is mercy in Your sight",
    ].join("\n");
    expect(chordRowsToInline(ug)).toBe("For (Dm)I know there is mercy in (G)Your sight");
  });

  it("keeps the exact column when two chords share one word", () => {
    // Both land inside "Amazing"; the second is a real mid-word change.
    expect(chordRowsToInline("C    G\nAmazing")).toBe("(C)Amazi(G)ng");
  });

  it("turns a chord row with no lyric under it into an instrumental line", () => {
    expect(chordRowsToInline("G  C  D\n\nnext bit")).toBe("(G) (C) (D)\n\nnext bit");
    // "Am" is followed by another chord row, so only "F" gets a lyric.
    expect(chordRowsToInline("Am\nF\nlyric")).toBe("(Am)\n(F)lyric");
  });

  it("leaves text with no chord rows untouched", () => {
    const plain = "Amazing grace how sweet the sound\nThat saved a wretch like me";
    expect(chordRowsToInline(plain)).toBe(plain);
  });

  it("round-trips back to the same anchors", () => {
    const inline = chordRowsToInline("    Am\nThe lifting of my hands");
    const { text, chords } = parseChordLine(inline);
    expect(text).toBe("The lifting of my hands");
    expect(chords).toEqual([{ chord: "Am", index: 4 }]);
    expect(text.slice(4, 11)).toBe("lifting");
  });
});

describe("chordStreamToInline (WorshipTogether layout)", () => {
  // One chord per line, lyric split into runs around it. The trailing space on
  // a run is what says "the next chord is inside this line".
  const WT = [
    "Verse 1",
    "  ",
    "The ",
    "G ",
    "splendor of the ",
    "D/F# ",
    "King",
    " Em7 ",
    "Clothed in majesty",
    "  ",
    "Let all the earth ",
    "Cmaj7 ",
    "rejoice",
    "  ",
    "All the earth rejoice",
  ].join("\n");

  it("is recognised as a stream, not a column sheet", () => {
    expect(looksLikeChordStream(WT)).toBe(true);
    expect(looksLikeChordStream("C\nfirst line\nAm\nsecond line")).toBe(false);
  });

  it("rebuilds the original lines", () => {
    expect(normaliseChordSheet(WT)).toBe(
      [
        "[Verse 1]",
        "The (G)splendor of the (D/F#)King",
        "(Em7)Clothed in majesty",
        "Let all the earth (Cmaj7)rejoice",
        "All the earth rejoice",
      ].join("\n"),
    );
  });

  it("breaks the line when a run ends without a trailing space", () => {
    // "King" is complete, so Em7 belongs to the next line, not to "King".
    expect(chordStreamToInline("King\n Em7 \nClothed")).toBe("King\n(Em7)Clothed");
    // "The " is mid-phrase, so G stays inside the line.
    expect(chordStreamToInline("The \nG \nsplendor")).toBe("The (G)splendor");
  });

  it("brackets bare section labels so they aren't projected", () => {
    expect(chordStreamToInline("Verse 1\n  \nThe \nG \nword")).toBe("[Verse 1]\nThe (G)word");
    expect(chordStreamToInline("Chorus\n  \nThe \nG \nword")).toBe("[Chorus]\nThe (G)word");
    // Not a section name, so it stays a lyric.
    expect(chordStreamToInline("Hello there\n  \nThe \nG \nword")).toBe("Hello there\nThe (G)word");
  });
});

describe("chordStreamToInline: mid-word chords, bars and optional chords", () => {
  // From WorshipTogether's "Christmas Sanctus". The indent on " G " says a
  // line starts there; "ho-" + "G " + "ly" is one word with a chord inside it,
  // which the trailing-space fallback alone split into two lines.
  const SANCTUS = [
    "Intro",
    " |G ///|Bm ///|G ///|Bm ///|   ",
    "Verse 1",
    " G ",
    "Holy, holy, ",
    "D/F# ",
    "ho-",
    "G ",
    "ly, ",
    " C ",
    "In a manger ",
    "G ",
    "lowly",
    " D/F# ",
    "Christ the Son now ",
    "Em ",
    "veiled in ",
    "D ",
    "flesh",
    "  ",
    "In ",
    "D/A ",
    "our hu",
    "A ",
    "mani",
    "D ",
    "ty",
    " Am7 ",
    "Hail His ",
    "D/F# ",
    "majes",
    "(Ab) ",
    "ty",
    "  ",
    "Verse 2",
    " C ",
    "   Sings the virgin ",
    "G ",
    "Mary",
    "  ",
    "Outro",
    " |G ///|Bm ///|G ///|Bm ///|G",
  ].join("\n");

  it("trusts the indent for line starts, keeps words whole, and reads bars", () => {
    expect(normaliseChordSheet(SANCTUS)).toBe(
      [
        "[Intro]",
        "(G) (Bm) (G) (Bm)",
        "[Verse 1]",
        "(G)Holy, holy, (D/F#)ho(G)ly,",
        "(C)In a manger (G)lowly",
        "(D/F#)Christ the Son now (Em)veiled in (D)flesh",
        "In (D/A)our hu(A)mani(D)ty",
        "(Am7)Hail His (D/F#)majes(Ab)ty",
        "[Verse 2]",
        "(C)Sings the virgin (G)Mary",
        "[Outro]",
        "(G) (Bm) (G) (Bm) (G)",
      ].join("\n"),
    );
  });

  it("keeps the old trailing-space reading when nothing is indented", () => {
    expect(chordStreamToInline("The \nG \nsplendor\nC \nNew line")).toBe(
      "The (G)splendor\n(C)New line",
    );
  });

  it("reads bar lines only when every token is a chord or a beat mark", () => {
    expect(barLineChords("|G ///|Bm ///|")).toEqual(["G", "Bm"]);
    expect(barLineChords("| C / / / | Am7 % | x2")).toEqual(["C", "Am7"]);
    expect(barLineChords("G ///")).toBeNull();
    expect(barLineChords("|Hello there|")).toBeNull();
  });

  it("turns bar lines in a column sheet into instrumental lines", () => {
    expect(normaliseChordSheet("|G ///|C ///|\nG       C\nAmazing grace\nD\nhow sweet")).toBe(
      "(G) (C)\n(G)Amazing (C)grace\n(D)how sweet",
    );
  });
});

describe("chordStreamToInline with numbers (WorshipTogether's Nashville-number layout)", () => {
  // Same one-chord-per-line shape, but the chords are bare scale degrees —
  // no key anywhere in the paste, since numbers are meant to be key-agnostic.
  const WT_NUMBERS = [
    "Verse 1",
    " 1 ",
    "When the music ",
    "5 ",
    "fades, all is stripped ",
    "2m ",
    "away",
  ].join("\n");

  it("is recognised as a number stream, not a letter one", () => {
    expect(looksLikeChordStream(WT_NUMBERS)).toBe(false);
    expect(looksLikeChordStream(WT_NUMBERS, { numbers: true })).toBe(true);
  });

  it("looksLikeNumberChordStream: the check the paste handler uses to pick numbers display", () => {
    expect(looksLikeNumberChordStream(WT_NUMBERS)).toBe(true);
    // A real letter stream is a letter stream, never also a number one — "G"
    // and "D/F#" aren't valid Nashville degrees anyway, but the priority
    // matters more generally: letters are never reinterpreted as numbers.
    const letterStream = ["The ", "G ", "splendor of the ", "D/F# ", "King"].join("\n");
    expect(looksLikeNumberChordStream(letterStream)).toBe(false);
    expect(looksLikeNumberChordStream("just some lyrics, no chords at all")).toBe(false);
  });

  it("converts degrees to letters relative to the given key", () => {
    expect(chordStreamToInline(WT_NUMBERS, { numbers: true, key: "C" })).toBe(
      "[Verse 1]\n(C)When the music (G)fades, all is stripped (Dm)away",
    );
    // Same degrees, different key — the shape survives, the letters don't.
    expect(chordStreamToInline(WT_NUMBERS, { numbers: true, key: "G" })).toBe(
      "[Verse 1]\n(G)When the music (D)fades, all is stripped (Am)away",
    );
  });

  it("defaults to C with no key given", () => {
    expect(chordStreamToInline(WT_NUMBERS, { numbers: true })).toBe(
      "[Verse 1]\n(C)When the music (G)fades, all is stripped (Dm)away",
    );
  });

  it("handles slash chords", () => {
    expect(chordStreamToInline("The \n5/7 \nsong", { numbers: true, key: "C" })).toBe(
      "The (G/B)song",
    );
  });

  it("runs through normaliseChordSheet only after the letter reading fails", () => {
    expect(normaliseChordSheet(WT_NUMBERS)).toBe(
      chordStreamToInline(WT_NUMBERS, { numbers: true }),
    );
    // A real letter stream is never reinterpreted as numbers.
    const letterStream = ["The ", "G ", "splendor of the ", "D/F# ", "King"].join("\n");
    expect(normaliseChordSheet(letterStream)).toBe(chordStreamToInline(letterStream));
  });

  it("produces chords the rest of the app recognises", () => {
    const folded = chordStreamToInline(WT_NUMBERS, { numbers: true, key: "C" });
    expect(hasChords(folded)).toBe(true);
    expect(stripChords(folded.split("\n")[1])).toBe("When the music fades, all is stripped away");
  });
});

describe("inlineToChordRows / readChordRows (the editor's chord-sheet view)", () => {
  const roundTrip = (stored: string) => readChordRows(inlineToChordRows(stored), stored);

  it("lays chords out over the words they sit on", () => {
    expect(inlineToChordRows("Bless the (C)Lord, O my (G)soul,")).toBe(
      ["          C          G", "Bless the Lord, O my soul,"].join("\n"),
    );
  });

  it("leaves a line without chords alone", () => {
    expect(inlineToChordRows("[Verse 1]\nno chords here")).toBe("[Verse 1]\nno chords here");
  });

  it("stands an instrumental row on its own", () => {
    expect(inlineToChordRows("(G) (C) (D)")).toBe("G C D");
    expect(roundTrip("(G) (C) (D)")).toBe("(G) (C) (D)");
  });

  it("separates an instrumental row from the lyric under it", () => {
    // Without the blank line the reader would fold these chords into the lyric.
    expect(inlineToChordRows("(G) (C)\nAmazing grace")).toBe("G C\n\nAmazing grace");
  });

  it("returns unedited text byte for byte", () => {
    for (const stored of [
      "Amazing (G)grace how (C)sweet the sound",
      "[Verse 1]\n(G)Holy is the (C)Lord\nplain line\n(Am)another",
      "trailing chord here (D)",
      "Ama(G)zing",
      "no chords at all",
      "",
    ]) {
      expect(roundTrip(stored), stored).toBe(stored);
    }
  });

  // The row can't always state the true column: "Dsus4" is five wide but the
  // next chord sits four characters later, so the label has to be nudged right.
  // Reading columns alone would shift those chords on the first keystroke.
  it("holds chords that are too close to lay out exactly", () => {
    const stored = "the (Dsus4)even(D)ing (G)come(Gsus4)s";
    const box = inlineToChordRows(stored);
    expect(box).toBe("    Dsus4 D G   Gsus4\nthe evening comes");
    // Columns alone drift the D from "even|ing" to "evenin|g".
    expect(chordRowsToInline(box, { snap: false })).toBe("the (Dsus4)evenin(D)g (G)come(Gsus4)s");
    // With the previous text to compare against, it survives untouched.
    expect(readChordRows(box, stored)).toBe(stored);
  });

  it("re-derives only the line that changed", () => {
    const stored = "(G)Holy is the (C)Lord\n(Am)God of (F)might";
    const box = inlineToChordRows(stored);
    const edited = box.replace("Holy is the Lord", "Holy is the King");
    expect(readChordRows(edited, stored)).toBe("(G)Holy is the (C)King\n(Am)God of (F)might");
  });

  it("round-trips a numbered sheet", () => {
    const stored = "(G)one (C)two";
    const toNumber = (c: string) => chordToNumber(c, "G");
    const box = inlineToChordRows(stored, toNumber);
    expect(box).toBe("1   4\none two");
    expect(readChordRows(box, stored, { numbers: true, render: toNumber })).toBe(stored);
  });

  it("still snaps by default, for sheets pasted from elsewhere", () => {
    // Column 5 lands inside "Amazing", so snapping pulls it to the word start.
    expect(chordRowsToInline("     G\nAmazing grace")).toBe("(G)Amazing grace");
    expect(chordRowsToInline("     G\nAmazing grace", { snap: false })).toBe("Amazi(G)ng grace");
  });
});

describe("boxOffsetLine / lyricCaretForStoredLine (caret survives editing a chord)", () => {
  // Reported bug: backspacing a chord label sent the caret to the very end of
  // the box. Editing a chord row always reflows its column padding, and a
  // controlled textarea whose value changes out from under it resets the
  // caret to the end unless something puts it back explicitly.
  const lyrics = "Amazing (G)grace how (C)sweet the sound";
  const box = inlineToChordRows(lyrics); // "        G         C\nAmazing grace how sweet the sound"

  it("identifies the chord row versus the lyric beneath it", () => {
    expect(boxOffsetLine(lyrics, 0)).toEqual({ storedLine: 0, kind: "row", column: 0 });
    expect(boxOffsetLine(lyrics, box.indexOf("G"))).toEqual({
      storedLine: 0,
      kind: "row",
      column: box.indexOf("G"),
    });
    const lyricStart = box.indexOf("\n") + 1;
    expect(boxOffsetLine(lyrics, lyricStart)).toEqual({ storedLine: 0, kind: "lyric", column: 0 });
    expect(boxOffsetLine(lyrics, box.length)).toMatchObject({ storedLine: 0, kind: "lyric" });
  });

  it("tracks which stored line on a multi-line lyric", () => {
    const multi = "Amazing (G)grace\nhow (C)sweet the (D)sound";
    const mbox = inlineToChordRows(multi);
    const secondRowStart = mbox.split("\n").slice(0, 2).join("\n").length + 1;
    expect(boxOffsetLine(multi, secondRowStart)).toMatchObject({ storedLine: 1, kind: "row" });
  });

  it("lands the caret on the word a deleted chord was over, not just its line", () => {
    // Caret sits right after the "G" label — as if backspacing had just
    // erased it — and the row reflows once the chord itself is gone.
    const hit = boxOffsetLine(lyrics, box.indexOf("G") + 1)!;
    const afterDelete = "Amazing grace how (C)sweet the sound";
    const caret = lyricCaretForStoredLine(afterDelete, hit.storedLine, hit.column);
    const newBox = inlineToChordRows(afterDelete);
    const lyricLine = newBox.split("\n")[1];
    const caretInLine = caret - (newBox.indexOf("\n") + 1);
    // "grace" is exactly what the deleted G chord was anchored to — the old
    // caret's column carries over, landing inside that word rather than at
    // the far end of the box, or even just at the start of the line.
    const graceStart = lyricLine.indexOf("grace");
    expect(caretInLine).toBeGreaterThanOrEqual(graceStart);
    expect(caretInLine).toBeLessThanOrEqual(graceStart + "grace".length);
  });

  it("falls back to the end of the box when the stored line is gone entirely", () => {
    expect(lyricCaretForStoredLine("", 0, 5)).toBe(0);
  });
});

describe("caretAfterLyricEdit (typing on a lyric line under chords)", () => {
  // Reported bug: on a chord line, typed letters came out backwards and
  // backspace left the caret one place to the right. Each step below replays
  // what the editor's onChange does: splice the box, read it back, re-place
  // the caret, then the browser types at that caret.
  const type = (lyrics: string, caret: number, insert: string, del = 0) => {
    const box = inlineToChordRows(lyrics);
    const before = boxOffsetLine(lyrics, caret)!;
    const boxValue = box.slice(0, caret - del) + insert + box.slice(caret);
    const boxCaret = caret - del + insert.length;
    const next = readChordRows(boxValue, lyrics, { snap: false });
    return { next, caret: caretAfterLyricEdit(next, before.storedLine, boxValue, boxCaret) };
  };

  it("types letters forwards", () => {
    let lyrics = "And say You are (G)K";
    let caret = inlineToChordRows(lyrics).length; // right after "K"
    for (const ch of "ing") ({ next: lyrics, caret } = type(lyrics, caret, ch));
    expect(lyrics).toBe("And say You are (G)King");
    expect(caret).toBe(inlineToChordRows(lyrics).length);
  });

  it("leaves the caret in the gap after a backspace", () => {
    const lyrics = "Every (C)man will (G)bow down";
    const box = inlineToChordRows(lyrics);
    const afterW = box.indexOf("bow") + 3;
    const { next, caret } = type(lyrics, afterW, "", 1); // delete the "w"
    expect(next).toBe("Every (C)man will (G)bo down");
    const nextBox = inlineToChordRows(next);
    expect(nextBox.slice(caret - 2, caret)).toBe("bo");
    expect(nextBox.slice(caret, caret + 5)).toBe(" down");
  });
});

describe("caretAfterRowEdit (typing in a chord row)", () => {
  // Reported bug: typing in a chord row dropped the caret onto the lyric
  // below, so the rest of a chord ("m7" of "Am7") went into the words or
  // came out backwards. This replays the editor's whole onChange: splice the
  // box, read it back, re-place the caret (or, on a plain line, leave the
  // browser's own caret alone), then the browser types at that caret.
  const edit = (lyrics: string, caret: number, insert: string, del = 0) => {
    const box = inlineToChordRows(lyrics);
    const before = boxOffsetLine(lyrics, caret);
    const boxValue = box.slice(0, caret - del) + insert + box.slice(caret);
    const boxCaret = caret - del + insert.length;
    const next = readChordRows(boxValue, lyrics, { snap: false });
    if (!before || before.kind === "plain") {
      // Nothing re-places the caret: it survives only if the box re-renders
      // unchanged, otherwise the browser sends it to the end.
      const same = inlineToChordRows(next) === boxValue;
      return { next, caret: same ? boxCaret : inlineToChordRows(next).length };
    }
    const place = before.kind === "lyric" ? caretAfterLyricEdit : caretAfterRowEdit;
    return { next, caret: place(next, before.storedLine, boxValue, boxCaret) };
  };
  const typeAll = (lyrics: string, caret: number, text: string) => {
    for (const ch of text) ({ next: lyrics, caret } = edit(lyrics, caret, ch));
    return { lyrics, caret };
  };
  const base = "Every (C)man will (G)bow down";
  const afterG = inlineToChordRows(base).indexOf("G") + 1;

  it("types a multi-letter chord forwards and stays on the row", () => {
    const { lyrics, caret } = typeAll(base, afterG, "m7");
    expect(lyrics).toBe("Every (C)man will (Gm7)bow down");
    const box = inlineToChordRows(lyrics);
    expect(caret).toBe(box.indexOf("Gm7") + 3);
    expect(caret).toBeLessThanOrEqual(box.indexOf("\n")); // still on the row
  });

  it("survives a half-typed chord that briefly isn't one", () => {
    // "Gs" and "Gsu" aren't chords, so the row reads back as plain text
    // until "Gsus4" is complete.
    const { lyrics, caret } = typeAll(base, afterG, "sus4");
    expect(lyrics).toBe("Every (C)man will (Gsus4)bow down");
    expect(caret).toBe(inlineToChordRows(lyrics).indexOf("Gsus4") + 5);
  });

  it("backspaces inside a chord label and stays on the row", () => {
    const start = "Every (C)man will (Gm)bow down";
    const afterM = inlineToChordRows(start).indexOf("Gm") + 2;
    const { next, caret } = edit(start, afterM, "", 1);
    expect(next).toBe(base);
    expect(caret).toBe(afterG);
  });

  it("stays put when the row's only chord is deleted", () => {
    // The emptied row is kept as a blank line, so the caret stays where the
    // chord was rather than jumping into the lyric.
    const one = "Every man will (G)bow down";
    const g = inlineToChordRows(one).indexOf("G");
    const { next, caret } = edit(one, g + 1, "", 1);
    expect(inlineToChordRows(next).split("\n")[1]).toBe("Every man will bow down");
    expect(caret).toBe(g);
  });
});

describe("readChordRows: number tokens must convert back to letters", () => {
  // Reported bug: clicking the numbers-mode palette, or editing a numbered
  // row so it misses the exact-match cache, spliced the bare number in as
  // "(4)" — not a valid letter chord, so it was never recognised as a chord
  // again and leaked into the rendered lyric as literal text.
  const render = (c: string) => chordToNumber(c, "G");
  const read = (t: string) => (isNumberToken(t) ? numberToChord(t, "G") : t);

  it("converts a re-derived number token back to its letter chord", () => {
    const stored = "(G)Bless the (C)Lord";
    const box = inlineToChordRows(stored, render);
    // Widen a gap so the chunk misses the exact-match cache but keeps the same
    // chords, forcing the read-back path (not just the whitespace-only path).
    const edited = box.replace("1        4", "1         4");
    const out = readChordRows(edited, stored, { snap: false, numbers: true, render, read });
    expect(out).toBe("(G)Bless the (C)Lord");
    expect(out).not.toMatch(/\(\d/);
  });

  it("converts every chord on a fully rewritten numbered line", () => {
    const stored = "(G)one (C)two";
    const box = inlineToChordRows(stored, render);
    const edited = box.replace("one two", "one three");
    const out = readChordRows(edited, stored, { snap: false, numbers: true, render, read });
    expect(out).toBe("(G)one (C)three");
  });
});

describe("readChordRows: whitespace-only row edits are no-ops", () => {
  // Reported bug: clicking into the row right after a chord and hitting space
  // shifted that chord to a different, unrelated column — it "jumped".
  it("leaves the chord exactly where it was", () => {
    const stored = "Bless the (C)Lord, O my (G)soul,";
    const box = inlineToChordRows(stored);
    const [row, lyric] = box.split("\n");
    const idx = row.indexOf("C") + 1;
    const edited = `${row.slice(0, idx)} ${row.slice(idx)}\n${lyric}`;
    expect(readChordRows(edited, stored, { snap: false })).toBe(stored);
  });

  it("holds under the same edit in numbers mode too", () => {
    const render = (c: string) => chordToNumber(c, "G");
    const read = (t: string) => (isNumberToken(t) ? numberToChord(t, "G") : t);
    const stored = "(G)Bless the (C)Lord, O my (Am)soul,";
    const box = inlineToChordRows(stored, render);
    const [row, lyric] = box.split("\n");
    const idx = row.indexOf("4") + 1;
    const edited = `${row.slice(0, idx)}  ${row.slice(idx)}\n${lyric}`;
    expect(readChordRows(edited, stored, { snap: false, numbers: true, render, read })).toBe(
      stored,
    );
  });

  it("still re-derives when the chords themselves actually changed", () => {
    const stored = "Bless the (C)Lord, O my (G)soul,";
    const box = inlineToChordRows(stored);
    const edited = box.replace(/\bC\b/, "D");
    expect(readChordRows(edited, stored, { snap: false })).toBe("Bless the (D)Lord, O my (G)soul,");
  });
});

describe("insertChordAtBoxOffset (the chord palette)", () => {
  it("lands the chord on the word the caret sits in, not as raw text", () => {
    const lyrics = "Bless the Lord, O my soul,";
    const at = inlineToChordRows(lyrics).indexOf("Lord");
    const { lyrics: out } = insertChordAtBoxOffset(lyrics, at, "C");
    expect(out).toBe("Bless the (C)Lord, O my soul,");
  });

  it("never types the label into the middle of a word", () => {
    const lyrics = "Amazing grace";
    const at = inlineToChordRows(lyrics).indexOf("grace") + 2; // inside "gr|ace"
    const { lyrics: out } = insertChordAtBoxOffset(lyrics, at, "G");
    // The word must still read "grace" somewhere in the result — not "gr4ace".
    expect(out.replace(/\([^)]*\)/g, "")).toBe("Amazing grace");
  });

  it("stores the letter chord even when the box is showing numbers", () => {
    const lyrics = "Bless the Lord, O my soul,";
    const render = (c: string) => chordToNumber(c, "G");
    const at = inlineToChordRows(lyrics, render).indexOf("soul");
    const { lyrics: out } = insertChordAtBoxOffset(lyrics, at, "C", render);
    expect(out).toBe("Bless the Lord, O my (C)soul,");
  });

  it("chains: a second insert at the returned caret lands after the first", () => {
    const lyrics = "Bless the Lord, O my soul,";
    const r1 = insertChordAtBoxOffset(lyrics, inlineToChordRows(lyrics).indexOf("Lord"), "C");
    const r2 = insertChordAtBoxOffset(r1.lyrics, r1.caret, "G");
    // Both chords present, in the order they were placed, and no corruption.
    expect(r2.lyrics.replace(/\([^)]*\)/g, "")).toBe(lyrics);
    expect(r2.lyrics.indexOf("(C)")).toBeLessThan(r2.lyrics.indexOf("(G)"));
  });

  it("appends onto an existing instrumental line instead of colliding", () => {
    const lyrics = "(G) (C)";
    const { lyrics: out } = insertChordAtBoxOffset(lyrics, inlineToChordRows(lyrics).length, "D");
    expect(out).toBe("(G) (C) (D)");
  });

  it("never splices into a [Section] label", () => {
    const lyrics = "[Verse 1]\nno chords yet";
    const { lyrics: out } = insertChordAtBoxOffset(lyrics, 3, "G");
    expect(out.split("\n")[0]).toBe("[Verse 1]");
    expect(out).toBe("[Verse 1]\n(G)no chords yet");
  });

  it("falls back to appending when there is nothing to anchor to", () => {
    expect(insertChordAtBoxOffset("", 0, "G").lyrics).toBe("(G)");
    expect(insertChordAtBoxOffset("[Verse 1]", 3, "G").lyrics).toBe("[Verse 1]\n(G)");
  });

  it("round-trips through the box unchanged after insertion", () => {
    const lyrics = "Amazing (G)grace how sweet the sound";
    const at = inlineToChordRows(lyrics).lastIndexOf("sound");
    const { lyrics: out } = insertChordAtBoxOffset(lyrics, at, "C");
    const box = inlineToChordRows(out);
    expect(readChordRows(box, out, { snap: false })).toBe(out);
  });
});

describe("clearChordsAtBoxOffset (the palette's clear-line button)", () => {
  const lyrics = "Amazing (G)grace how (C)sweet\nThat (G)saved a wretch like (D)me";

  it("clears only the line the caret sits in, from its row", () => {
    const box = inlineToChordRows(lyrics);
    const caret = box.split("\n")[0].indexOf("C");
    const { lyrics: out } = clearChordsAtBoxOffset(lyrics, caret);
    expect(out).toBe("Amazing grace how sweet\nThat (G)saved a wretch like (D)me");
  });

  it("clears the same line when the caret is on its lyric instead", () => {
    const box = inlineToChordRows(lyrics);
    const caret = box.indexOf("sweet");
    const { lyrics: out } = clearChordsAtBoxOffset(lyrics, caret);
    expect(out).toBe("Amazing grace how sweet\nThat (G)saved a wretch like (D)me");
  });

  it("is a no-op on a line with no chords", () => {
    const two = "no chords here\n(G)has chords";
    expect(clearChordsAtBoxOffset(two, 3).lyrics).toBe(two);
  });

  it("works against a numbered row and still stores letters", () => {
    const render = (c: string) => chordToNumber(c, "G");
    const box = inlineToChordRows(lyrics, render);
    const caret = box.indexOf("4");
    const { lyrics: out } = clearChordsAtBoxOffset(lyrics, caret, render);
    expect(out).toBe("Amazing grace how sweet\nThat (G)saved a wretch like (D)me");
  });

  it("clears an instrumental-only line", () => {
    const out = clearChordsAtBoxOffset("(G) (C) (D)", 3).lyrics;
    expect(out.replace(/\([^)]*\)/g, "").trim()).toBe("");
  });
});

describe("numbers in the editor box", () => {
  it("shows chords as numbers and reads them back as letters", () => {
    const letters = "Amazing (G)grace how (Am)sweet (Cmaj7)the (G/B)sound (x2)";
    const numbers = "Amazing (1)grace how (2m)sweet (4maj7)the (1/3)sound (x2)";
    expect(lyricsToNumbers(letters, "G")).toBe(numbers);
    expect(numbersToLyrics(numbers, "G")).toBe(letters);
  });

  it("round-trips so the box isn't rewritten under the caret", () => {
    const key = "G";
    for (const shown of [
      "(1)one (2m)two (5)three",
      "(b3)flat three (b7)flat seven",
      "(4maj7)ext (17)seventh",
      "plain lyrics with (x2) and no chords",
    ]) {
      expect(lyricsToNumbers(numbersToLyrics(shown, key), key), shown).toBe(shown);
    }
  });

  it("tells numbers apart from letter chords", () => {
    expect(isNumberToken("1")).toBe(true);
    expect(isNumberToken("2m")).toBe(true);
    expect(isNumberToken("b3")).toBe(true);
    expect(isNumberToken("1/3")).toBe(true);
    expect(isNumberToken("G")).toBe(false);
    expect(isNumberToken("Am")).toBe(false);
    expect(isNumberToken("x2")).toBe(false);
  });

  it("names the right chord for a degree in a flat key", () => {
    expect(numberToChord("1", "Eb")).toBe("Eb");
    expect(numberToChord("6m", "Eb")).toBe("Cm");
    expect(numberToChord("4", "F")).toBe("Bb");
  });

  it("leaves lyric parentheses alone in both directions", () => {
    expect(lyricsToNumbers("sing (x2) now", "G")).toBe("sing (x2) now");
    expect(numbersToLyrics("sing (x2) now", "G")).toBe("sing (x2) now");
  });
});

describe("transposeLyrics", () => {
  it("moves every chord and leaves other brackets alone", () => {
    expect(transposeLyrics("Amazing (G)grace how (Am)sweet (x2)", "G", "A")).toBe(
      "Amazing (A)grace how (Bm)sweet (x2)",
    );
  });

  it("round-trips back to the original spelling", () => {
    const original = "(G)one (Em)two (C)three (D/F#)four";
    const there = transposeLyrics(original, "G", "Bb");
    expect(there).toBe("(Bb)one (Gm)two (Eb)three (F/A)four");
    expect(transposeLyrics(there, "Bb", "G")).toBe(original);
  });

  it("is a no-op when the key doesn't change", () => {
    expect(transposeLyrics("(G)x", "G", "G")).toBe("(G)x");
  });
});

describe("reapplyChords (editing with chords hidden)", () => {
  const FULL = [
    "Amazing (G)grace how (C)sweet the sound",
    "That (G)saved a wretch like (D)me",
  ].join("\n");

  it("hides chords without disturbing anything else", () => {
    expect(hideChords(FULL)).toBe("Amazing grace how sweet the sound\nThat saved a wretch like me");
    // Whitespace the user typed must survive, unlike the render-time strip.
    expect(hideChords("Amazing  (G)grace  ")).toBe("Amazing  grace  ");
  });

  it("is a no-op when nothing was edited", () => {
    expect(reapplyChords(FULL, hideChords(FULL))).toBe(FULL);
  });

  it("keeps chords on their word when a word is inserted before them", () => {
    const edited = "Oh amazing grace how sweet the sound\nThat saved a wretch like me";
    expect(reapplyChords(FULL, edited)).toBe(
      "Oh amazing (G)grace how (C)sweet the sound\nThat (G)saved a wretch like (D)me",
    );
  });

  it("keeps chords when a word is deleted elsewhere in the line", () => {
    const edited = "Amazing grace how sweet sound\nThat saved a wretch like me";
    expect(reapplyChords(FULL, edited)).toBe(
      "Amazing (G)grace how (C)sweet sound\nThat (G)saved a wretch like (D)me",
    );
  });

  it("drops only the chord whose own word was deleted", () => {
    const edited = "Amazing grace how the sound\nThat saved a wretch like me";
    // "sweet" is gone, so its (C) goes; (G) on "grace" stays.
    expect(reapplyChords(FULL, edited)).toBe(
      "Amazing (G)grace how the sound\nThat (G)saved a wretch like (D)me",
    );
  });

  it("keeps other lines intact when one line is rewritten", () => {
    const edited = "completely different words\nThat saved a wretch like me";
    expect(reapplyChords(FULL, edited)).toBe(
      "completely different words\nThat (G)saved a wretch like (D)me",
    );
  });

  it("carries chords along when a line is inserted above", () => {
    const edited = "[Verse 1]\nAmazing grace how sweet the sound\nThat saved a wretch like me";
    expect(reapplyChords(FULL, edited)).toBe(
      "[Verse 1]\nAmazing (G)grace how (C)sweet the sound\nThat (G)saved a wretch like (D)me",
    );
  });

  it("takes the chords with a deleted line", () => {
    expect(reapplyChords(FULL, "Amazing grace how sweet the sound")).toBe(
      "Amazing (G)grace how (C)sweet the sound",
    );
  });

  it("preserves an instrumental line while its blank line survives", () => {
    const full = "Amazing (G)grace\n(G) (C) (D)\nnext line";
    // The gaps between the chords are left alone, so the line stays blank-looking
    // but keeps its place in the box.
    expect(hideChords(full)).toBe("Amazing grace\n  \nnext line");
    expect(reapplyChords(full, hideChords(full))).toBe(full);
  });

  // The invariant that keeps the caret from jumping: what the box shows after a
  // keystroke is exactly what the user typed.
  it("round-trips so the visible text is never rewritten", () => {
    for (const edited of [
      "Amazing grace how sweet the sound\nThat saved a wretch like me",
      "Oh amazing grace\nThat saved a wretch like me",
      "Amazing grace how sweet the sound\n\nThat saved a wretch like me",
      "totally new\nlines here",
      "",
    ]) {
      expect(hideChords(reapplyChords(FULL, edited)), edited).toBe(edited);
    }
  });

  describe("breaking a line", () => {
    it("sends the chords past the break down with their words", () => {
      const edited = "Amazing grace\nhow sweet the sound\nThat saved a wretch like me";
      expect(reapplyChords(FULL, edited)).toBe(
        "Amazing (G)grace\nhow (C)sweet the sound\nThat (G)saved a wretch like (D)me",
      );
    });

    it("leaves the chords behind when the break is at the end of a line", () => {
      const edited = "Amazing grace how sweet the sound\n\nThat saved a wretch like me";
      expect(reapplyChords(FULL, edited)).toBe(
        "Amazing (G)grace how (C)sweet the sound\n\nThat (G)saved a wretch like (D)me",
      );
    });

    it("splits a line three ways", () => {
      const edited = "Amazing grace\nhow sweet\nthe sound\nThat saved a wretch like me";
      expect(reapplyChords(FULL, edited)).toBe(
        "Amazing (G)grace\nhow (C)sweet\nthe sound\nThat (G)saved a wretch like (D)me",
      );
    });

    it("brings the chords back together when the lines are joined again", () => {
      const split = "Amazing (G)grace\nhow (C)sweet the sound";
      expect(reapplyChords(split, "Amazing grace how sweet the sound")).toBe(
        "Amazing (G)grace how (C)sweet the sound",
      );
    });

    it("still round-trips the visible text", () => {
      for (const edited of [
        "Amazing grace\nhow sweet the sound\nThat saved a wretch like me",
        "Amazing\ngrace\nhow\nsweet\nthe\nsound\nThat saved a wretch like me",
        "Amazing grace how sweet the sound\nThat saved a wretch\nlike me",
      ]) {
        expect(hideChords(reapplyChords(FULL, edited)), edited).toBe(edited);
      }
    });

    it("keeps the chord when a divider is typed flush against the next word", () => {
      // Typing --- immediately before a chorded word with no space merges them
      // into one token ("me" -> "---me"). A same-count edit like this goes
      // through reanchorLine, not reanchorBlock, so it needs its own case.
      let lyrics = "That (G)saved a wretch like (D)me";
      lyrics = reapplyChords(lyrics, "That saved a wretch like ---me");
      expect(lyrics).toBe("That (G)saved a wretch like (D)---me");
      lyrics = reapplyChords(lyrics, "That saved a wretch like ---\nme");
      expect(lyrics).toBe("That (G)saved a wretch like ---\n(D)me");
    });
  });
});

describe("ChordPro", () => {
  const SONG = [
    "{title: Amazing Grace}",
    "{key: G}",
    "# a comment nobody needs",
    "{start_of_verse: Verse 1}",
    "A[G]mazing grace how [C]sweet the [G]sound",
    "That [G]saved a wretch like [D]me",
    "{end_of_verse}",
    "{soc}",
    "[G]Praise Him",
    "{eoc}",
  ].join("\n");

  it("recognises it", () => {
    expect(looksLikeChordPro(SONG)).toBe(true);
  });

  it("converts chords, keeps sections, drops the metadata", () => {
    expect(chordProToInline(SONG)).toBe(
      [
        "[Verse 1]",
        "A(G)mazing grace how (C)sweet the (G)sound",
        "That (G)saved a wretch like (D)me",
        "[Chorus]",
        "(G)Praise Him",
      ].join("\n"),
    );
  });

  it("uses a comment as the section label when that is all there is", () => {
    const text = "{c: Bridge}\n[G]One day [C]soon\n[D]We will [G]see";
    expect(chordProToInline(text)).toBe("[Bridge]\n(G)One day (C)soon\n(D)We will (G)see");
  });

  it("runs through normaliseChordSheet, so a paste just works", () => {
    expect(normaliseChordSheet(SONG)).toBe(chordProToInline(SONG));
  });

  describe("chordProKey", () => {
    it("reads and normalises the declared key", () => {
      expect(chordProKey(SONG)).toBe("G");
      expect(chordProKey("{key: Am}\n[G]words")).toBe("C"); // minor folds to its relative major
    });

    it("returns null when there is no key directive", () => {
      expect(chordProKey("{title: Untitled}\n[G]words")).toBeNull();
    });

    it("returns null rather than a key it can't make sense of", () => {
      expect(chordProKey("{key: nonsense}\n[G]words")).toBeNull();
    });
  });

  it("leaves this app's own format alone", () => {
    const ours = "[Verse 1]\nAmazing (G)grace how (C)sweet\n[Chorus]\nPraise (G)Him";
    expect(looksLikeChordPro(ours)).toBe(false);
    expect(normaliseChordSheet(ours)).toBe(ours);
  });

  it("does not mistake section labels for chords", () => {
    // "[A]" and "[C]" are both real chord tokens, but on a line of their own
    // they're headings, not chords over a word.
    const labelled = "[A]\nsome words here\n[C]\nmore words here";
    expect(looksLikeChordPro(labelled)).toBe(false);
    expect(normaliseChordSheet(labelled)).toBe(labelled);
  });

  it("needs more than one inline bracket to fire", () => {
    const stray = "Take the [A] train\nand nothing else here";
    expect(looksLikeChordPro(stray)).toBe(false);
    expect(normaliseChordSheet(stray)).toBe(stray);
  });

  it("leaves a non-chord bracket as the label it is", () => {
    const mixed = "{soc}\n[G]Praise [C]Him\n[Instrumental]\n[D]Sing [G]out";
    expect(chordProToInline(mixed)).toBe(
      "[Chorus]\n(G)Praise (C)Him\n[Instrumental]\n(D)Sing (G)out",
    );
  });

  it("produces lyrics the rest of the app can read back", () => {
    const folded = chordProToInline(SONG);
    expect(hasChords(folded)).toBe(true);
    expect(stripChords(folded.split("\n")[1])).toBe("Amazing grace how sweet the sound");
    expect(guessKey(folded)).toBe("G");
  });
});

describe("breakLineAtBoxOffset (Enter with chords on show)", () => {
  // The box puts chords on their own row above the lyric, so a caret offset has
  // to count through both.
  const LYRICS = "Amazing (G)grace how (C)sweet the (G)sound";

  const boxCaretAfter = (word: string) => {
    const box = inlineToChordRows(LYRICS);
    return box.indexOf(`${word} `, box.indexOf("\n")) + word.length;
  };

  it("takes the chords past the caret down to the new line", () => {
    const result = breakLineAtBoxOffset(LYRICS, boxCaretAfter("grace"));
    expect(result?.lyrics).toBe("Amazing (G)grace\n how (C)sweet the (G)sound");
  });

  it("leaves the line alone when the break is at its end", () => {
    const box = inlineToChordRows(LYRICS);
    const result = breakLineAtBoxOffset(LYRICS, box.length);
    expect(result?.lyrics).toBe("Amazing (G)grace how (C)sweet the (G)sound\n");
  });

  it("moves every chord down when the break is at the start", () => {
    const box = inlineToChordRows(LYRICS);
    const result = breakLineAtBoxOffset(LYRICS, box.indexOf("\n") + 1);
    expect(result?.lyrics).toBe("\nAmazing (G)grace how (C)sweet the (G)sound");
  });

  it("puts the caret on the new lyric line, below its chord row", () => {
    const result = breakLineAtBoxOffset(LYRICS, boxCaretAfter("grace"));
    const box = inlineToChordRows(result!.lyrics);
    // Everything before the caret is the first line's row and lyric, plus the
    // new line's own chord row — the caret sits at the start of its lyric.
    expect(box.slice(result!.caret)).toBe(" how sweet the sound");
  });

  it("splits a chordless line without inventing chords", () => {
    const plain = "Amazing (G)grace\nplain second line";
    const box = inlineToChordRows(plain);
    // Breaking on the space carries it down, exactly as a plain Enter would.
    const result = breakLineAtBoxOffset(plain, box.indexOf("second") - 1);
    expect(result?.lyrics).toBe("Amazing (G)grace\nplain\n second line");
  });

  it("only ever moves chords, never the words", () => {
    const box = inlineToChordRows(LYRICS);
    for (let at = 0; at <= box.length; at++) {
      const result = breakLineAtBoxOffset(LYRICS, at);
      if (!result) continue;
      // A break inserts a newline and nothing else, so taking the newlines back
      // out has to return the lyric character for character — including a break
      // made in the middle of a word.
      expect(hideChords(result.lyrics).replace(/\n/g, ""), `caret ${at}`).toBe(hideChords(LYRICS));
    }
  });
});

describe("normaliseKeyTag", () => {
  it("passes major tags through", () => {
    expect(normaliseKeyTag("G")).toBe("G");
    expect(normaliseKeyTag("Bb")).toBe("Bb");
    expect(normaliseKeyTag("F#")).toBe("F#");
  });

  it("folds a minor tag to its relative major", () => {
    expect(normaliseKeyTag("Am")).toBe("C");
    expect(normaliseKeyTag("Em")).toBe("G");
    expect(normaliseKeyTag("Bm")).toBe("D");
    expect(normaliseKeyTag("C#m")).toBe("E");
  });

  it("rejects anything it can't place", () => {
    expect(normaliseKeyTag("")).toBe(null);
    expect(normaliseKeyTag("H")).toBe(null);
    expect(normaliseKeyTag("nonsense")).toBe(null);
  });
});

describe("diatonicChords", () => {
  it("gives the chord palette for a key", () => {
    expect(diatonicChords("G")).toEqual(["G", "Am", "Bm", "C", "D", "Em", "F#dim"]);
    expect(diatonicChords("C")).toEqual(["C", "Dm", "Em", "F", "G", "Am", "Bdim"]);
  });

  it("spells a flat key with flats", () => {
    expect(diatonicChords("F")).toEqual(["F", "Gm", "Am", "Bb", "C", "Dm", "Edim"]);
    expect(diatonicChords("Eb")).toEqual(["Eb", "Fm", "Gm", "Ab", "Bb", "Cm", "Ddim"]);
  });

  it("numbers the palette consistently", () => {
    expect(diatonicChords("G").map((c) => chordToNumber(c, "G"))).toEqual([
      "1",
      "2m",
      "3m",
      "4",
      "5",
      "6m",
      "7dim",
    ]);
  });
});

describe("isChordRow / looksLikeChordSheet", () => {
  it("spots chord rows", () => {
    expect(isChordRow("C")).toBe(true);
    expect(isChordRow("   Dm                           G")).toBe(true);
    expect(isChordRow("G/B  Am7  Cmaj7")).toBe(true);
    expect(isChordRow("")).toBe(false);
    expect(isChordRow("The lifting of my hands")).toBe(false);
    expect(isChordRow("Am I the one")).toBe(false);
  });

  it("needs two chord rows before it will rewrite anything", () => {
    // A lyric with one accidental single-letter line must not be converted.
    expect(looksLikeChordSheet("A\nlong time ago\nsomething else")).toBe(false);
    expect(looksLikeChordSheet("C\nfirst line\nAm\nsecond line")).toBe(true);
  });
});

describe("toChordSegments", () => {
  it("puts each chord above its own word and keeps break opportunities", () => {
    const segs = toChordSegments(parseChordLine("Amazing (G)grace how (C)sweet"));
    expect(segs).toEqual([
      { chord: undefined, text: "Amazing", space: true },
      { chord: "G", text: "grace", space: true },
      { chord: undefined, text: "how", space: true },
      { chord: "C", text: "sweet", space: false },
    ]);
  });

  it("splits a word when a chord lands mid-word", () => {
    const segs = toChordSegments(parseChordLine("Ama(G)zing"));
    expect(segs).toEqual([
      { chord: undefined, text: "Ama", space: false },
      { chord: "G", text: "zing", space: false },
    ]);
  });

  it("applies the render function to every chord", () => {
    const segs = toChordSegments(parseChordLine("Amazing (G)grace how (Am)sweet"), (c) =>
      chordToNumber(c, "G"),
    );
    expect(segs.map((s) => s.chord)).toEqual([undefined, "1", undefined, "2m"]);
  });

  it("joins chords that share an anchor", () => {
    const segs = toChordSegments(parseChordLine("(G)(C)sound"));
    expect(segs).toEqual([{ chord: "G C", text: "sound", space: false }]);
  });

  it("emits a trailing chord with no text under it", () => {
    const segs = toChordSegments(parseChordLine("sound (D)"));
    expect(segs).toEqual([
      { chord: undefined, text: "sound", space: true },
      { chord: "D", text: "", space: false },
    ]);
  });
});

describe("normaliseChordSheet: chords marked with an asterisk", () => {
  it("reads the row as chords and keeps them over the same words", () => {
    const sheet = (mark: string) =>
      [
        "[Verse 1]",
        "G              D7       G",
        "Angels we have heard on high",
        `G${mark}                D7   G`,
        "And the mountains in reply",
      ].join("\n");
    expect(normaliseChordSheet(sheet("*"))).toBe(normaliseChordSheet(sheet(" ")));
    expect(normaliseChordSheet(sheet("*"))).toBe(
      [
        "[Verse 1]",
        "(G)Angels we have (D7)heard on (G)high",
        "(G)And the mountains (D7)in (G)reply",
      ].join("\n"),
    );
  });

  it("splits the slides as if the asterisk weren't there", () => {
    const sheet = "G\nOne\nG\nTwo\nG*   D7\nThree now\nG\nFour";
    expect(applyDividers(normaliseChordSheet(sheet), 2)).toBe(
      "(G)One\n(G)Two\n---\n(G)Three (D7)now\n(G)Four",
    );
  });

  it("handles several marks, bar lines and ChordPro", () => {
    expect(normaliseChordSheet("C**   G/B*\nfirst line\nAm*\nsecond line")).toBe(
      "(C)first (G/B)line\n(Am)second line",
    );
    expect(normaliseChordSheet("|G* ///|C* ///|\nC\nfirst\nAm\nsecond")).toBe(
      "(G) (C)\n(C)first\n(Am)second",
    );
    expect(normaliseChordSheet("{title: T}\n[G*]Angels we have [D7]heard")).toBe(
      "(G)Angels we have (D7)heard",
    );
  });

  it("leaves asterisks in lyrics, and pastes that aren't chord sheets, alone", () => {
    expect(normaliseChordSheet("C\nfirst line*\nAm\n* second line")).toBe(
      "(C)first line*\n(Am)* second line",
    );
    for (const plain of ["G*\nJust a lyric", "Come* and see\r\nA* star"]) {
      expect(normaliseChordSheet(plain)).toBe(plain);
    }
  });
});

describe("cleanSectionLabels (notes after a section label)", () => {
  it("drops a repeat however it's written", () => {
    for (const l of [
      "[Chorus] x3",
      "[Chorus] (x3)",
      "[Chorus]: X 3",
      "[Chorus] 3x",
      "[Chorus] ×3",
      "[Chorus] 3 times",
      "[Chorus x3]",
      "[Chorus (3x)]",
      "Chorus x3",
      "Chorus (x3)",
    ]) {
      expect(cleanSectionLabels(l), l).toBe("[Chorus]");
    }
    expect(cleanSectionLabels("[Verse 2] x2")).toBe("[Verse 2]");
    expect(cleanSectionLabels("[Riff] x2")).toBe("[Riff]");
    expect(cleanSectionLabels("[Chorus] x3\r\nSing\r\n")).toBe("[Chorus]\nSing\n");
    expect(cleanSectionLabels("[Chorus]\r\nSing")).toBe("[Chorus]\r\nSing");
  });

  it("drops other notes to the band", () => {
    expect(cleanSectionLabels("[Chorus] softly")).toBe("[Chorus]");
    expect(cleanSectionLabels("[Final Chorus] *")).toBe("[Final Chorus]");
    expect(cleanSectionLabels("[Bridge] (repeat and build up slowly)")).toBe("[Bridge]");
    expect(cleanSectionLabels("[Chorus] x2, then straight to the bridge")).toBe("[Chorus]");
  });

  it("keeps chords and whole lyric lines that share the label's line", () => {
    expect(cleanSectionLabels("[Intro] G D/F# Em C x2")).toBe("[Intro]\nG D/F# Em C\n");
    expect(cleanSectionLabels("[Chorus] Come on ring those bells")).toBe(
      "[Chorus]\nCome on ring those bells",
    );
  });

  it("leaves everything else alone", () => {
    for (const l of [
      "[Chorus]",
      "Chorus",
      "[G]Angels we have",
      "[G] x2",
      "[N.C.]Angels we have",
      "Chorus of angels sing",
      "Sing it x3",
      "",
    ]) {
      expect(cleanSectionLabels(l), l).toBe(l);
    }
  });

  it("splits a chord sheet's slides as if the note weren't there", () => {
    const sheet = (note: string) =>
      [
        `[Chorus]${note}`,
        "G                        Am",
        "Come on ring those bells light the Christmas tree",
        "D7                G",
        "Jesus is the King born for you and me",
        "                         Am",
        "Come on ring those bells everybody say",
        "D7                          Am   G",
        "Jesus we remember this Your Birthday",
      ].join("\n");
    const slides = applyDividers(normaliseChordSheet(sheet(" x3")), 2);
    expect(slides).toBe(applyDividers(normaliseChordSheet(sheet("")), 2));
    expect(slides.split("\n---\n")).toHaveLength(2);
    expect(slides.startsWith("[Chorus]\n(G)Come on")).toBe(true);
  });

  it("reads a chord row that ends in a repeat", () => {
    expect(normaliseChordSheet("[Intro] G D x2\n[Verse 1]\nC  G x2\nOh come\nAm\nNow")).toBe(
      "[Intro]\n(G) (D)\n\n[Verse 1]\n(C)Oh (G)come\n(Am)Now",
    );
  });
});

describe("N.C. (no chord)", () => {
  const sheet = [
    "[Verse]",
    "N.C.      C    D",
    "Feliz Navidad,",
    "      G",
    "Feliz Navidad,",
    "      C                 D     G",
    "Feliz Navidad, próspero año y felicidad.",
  ].join("\n");
  const stored = normaliseChordSheet(sheet);

  it("reads the row as chords, however it's written", () => {
    expect(stored.split("\n")[1]).toBe("(N.C.)Feliz (C)Navidad,(D)");
    for (const t of ["N.C.", "N.C", "NC", "N/C"]) expect(isChordToken(t), t).toBe(true);
    for (const t of ["nc", "No", "N", "NCC"]) expect(isChordToken(t), t).toBe(false);
  });

  it("never reaches the slides, and doesn't count as a lyric line", () => {
    expect(hideChords(stored)).not.toContain("N.C.");
    expect(applyDividers(stored, 2).split("\n---\n")).toHaveLength(2);
    expect(isInstrumentalSlide({ kind: "lyric", lines: ["(N.C.)"] })).toBe(true);
  });

  it("stays put when the song is transposed, numbered or has its key guessed", () => {
    expect(transposeLyrics("(N.C.)Feliz (C)Navidad", "G", "A")).toBe("(N.C.)Feliz (D)Navidad");
    expect(lyricsToNumbers("(N.C.)Feliz (C)Navidad", "G")).toBe("(N.C.)Feliz (4)Navidad");
    expect(guessKey(stored)).toBe("G");
  });

  it("survives the editor's chord rows", () => {
    const box = inlineToChordRows(stored);
    expect(readChordRows(box, stored)).toBe(stored);
    expect(readChordRows(box.replace("año", "ano"), stored)).toBe(stored.replace("año", "ano"));
  });

  it("is picked up in a song pasted before, at its next edit", () => {
    const old = "[Verse]\nN.C.      C    D\nFeliz Navidad,\n---\n(G)Next line";
    const box = inlineToChordRows(old);
    expect(box).toBe("[Verse]\nN.C.      C    D\nFeliz Navidad,\n---\nG\nNext line");
    const opts = { snap: false };
    expect(readChordRows(box.replace("Next", "Last"), old, opts)).toBe(
      "[Verse]\n(N.C.)Feliz Navi(C)dad,(D)\n---\n(G)Last line",
    );
  });
});
