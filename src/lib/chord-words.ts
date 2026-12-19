// Where a chord can sit in a lyric line. Words are split by spaces, except
// Chinese and Japanese, which are written without spaces: there every
// character is its own place for a chord.

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]/u;

export function isCjkChar(ch: string | undefined): boolean {
  return !!ch && CJK.test(ch);
}

/** A word (or character) starts at `i`, given `text[i]` isn't a space. */
function splitsBefore(text: string, i: number): boolean {
  return i === 0 || text[i - 1] === " " || isCjkChar(text[i]) || isCjkChar(text[i - 1]);
}

/** Every index a chord can be put at: each word's start, and each Chinese or
 *  Japanese character. */
export function chordWordStarts(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== " " && splitsBefore(text, i)) out.push(i);
  }
  return out;
}

/** The start of the word (or character) the index sits in. */
export function chordWordStartBefore(text: string, index: number): number {
  let i = index;
  while (i > 0 && text[i - 1] !== " " && !splitsBefore(text, i)) i -= 1;
  return i;
}

/** The line's words for matching chords across an edit, each Chinese or
 *  Japanese character on its own. */
export const CHORD_WORD_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]+/gu;
