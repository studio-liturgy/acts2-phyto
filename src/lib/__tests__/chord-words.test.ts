import { describe, expect, it } from "vitest";
import { chordWordStarts } from "@/lib/chord-words";
import { wordStartAt } from "@/lib/grid-chord-bus";
import { chordRowsToInline, hideChords, reapplyChords } from "@/lib/chords";

describe("chords over Chinese and Japanese characters", () => {
  it("every Chinese character is a place a chord can go", () => {
    expect(chordWordStarts("這是 第一個")).toEqual([0, 1, 3, 4, 5]);
    expect(chordWordStarts("Amazing grace")).toEqual([0, 8]);
    // Kana too; a Latin word beside them stays one word.
    expect(chordWordStarts("かみ God")).toEqual([0, 1, 3]);
  });

  it("a palette chord lands on the character at the caret", () => {
    expect(wordStartAt("在二千多年前", 3)).toBe(3);
    expect(wordStartAt("在二千多年前", 6)).toBe(5);
    expect(wordStartAt("這是 第一個", 2)).toBe(3);
    expect(wordStartAt("Amazing grace", 10)).toBe(8);
  });

  it("keeps a chord on its character when a character is added before it", () => {
    const full = "(A)在二千多(E)年前";
    const edited = "在這二千多年前";
    expect(hideChords(full)).toBe("在二千多年前");
    expect(reapplyChords(full, edited)).toBe("(A)在這二千多(E)年前");
  });

  it("a pasted chord sheet keeps a chord on the character under it", () => {
    expect(chordRowsToInline("D  E\n這是 第一個")).toBe("(D)這是 (E)第一個");
    expect(chordRowsToInline("D    E\n這是 第一個")).toBe("(D)這是 第一(E)個");
  });
});
