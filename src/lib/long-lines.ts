// "Split long lines": break lyric lines too wide for the slide into shorter
// ones, where a singer would breathe, instead of leaving the browser to wrap
// them and strand a word. The breaks are ordinary line breaks in the lyrics, so
// they can be moved or deleted by hand. What counts as too wide is the caller's
// (see measure-lyric.ts), which keeps this pure.

import {
  isChordOnlyLine,
  isChordRow,
  isChordToken,
  splitChordLine,
  stripChordsRaw,
} from "./chords";

/** Words that lean on the one after them: a line shouldn't end on one. */
const LEANS_ON_NEXT = new Set(
  (
    "a an the and or but nor of to in on at by for from with into unto upon o'er over under " +
    "through as than that this these those my your his her its our their thy thine who whose " +
    "which when where while if is are was were be been am will shall can may must would should " +
    "could have has had do does did not no so let i i'm i'll i've you're we're he's it's there's " +
    "oh o y e de del la el los las en un una que mi tu su con por para al se"
  ).split(" "),
);

/** Words that open a new phrase: a good place to start a line. */
const OPENS_PHRASE = new Set(
  (
    "and or but nor that who whose which when where while if for from with into unto upon o'er " +
    "over through till until as than because y que con por para cuando"
  ).split(" "),
);

const bare = (word: string) =>
  word
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

const PAUSE_RE = /[,;:.!?…—–]["'”’)\]]*$/;

/** Whether a bold, italic or underline marker is still open at the end. */
const marksOpen = (text: string) => (text.match(/\*{1,3}|__/g) ?? []).length % 2 === 1;

/** The best place to cut a line in two, as an index into its words, or null
 *  when it has nowhere to cut. */
function bestCut(words: string, width: (text: string) => number, max: number): number | null {
  const total = width(words);
  if (total <= 0) return null;
  let best: { at: number; cost: number } | null = null;
  for (const gap of words.matchAll(/(?<=\S)\s+(?=\S)/g)) {
    const at = gap.index;
    const left = words.slice(0, at);
    const right = words.slice(at).trim();
    if (marksOpen(left)) continue;
    const wide = [width(left), width(right)];
    // 0 for an even split, up to 1 for one that strands a word.
    let cost = Math.abs(wide[0] - wide[1]) / total;
    // Both halves fitting comes first, whenever any cut manages it.
    cost += wide.filter((w) => w > max).length * 2;
    if (PAUSE_RE.test(left)) cost -= 0.5;
    else if (LEANS_ON_NEXT.has(bare(left.split(/\s+/).pop() ?? ""))) cost += 0.4;
    if (OPENS_PHRASE.has(bare(right.split(/\s+/)[0]))) cost -= 0.15;
    if (!best || cost < best.cost) best = { at, cost };
  }
  return best?.at ?? null;
}

/** Drop the spaces a cut left at the start of a line, round any chord there. */
function trimLineStart(line: string): string {
  let chords = "";
  let rest = line.trimStart();
  for (;;) {
    const chord = /^\(([^()\s]+)\)/.exec(rest);
    if (!chord || !isChordToken(chord[1])) return chords + rest;
    chords += chord[0];
    rest = rest.slice(chord[0].length).trimStart();
  }
}

function breakLine(line: string, width: (text: string) => number, max: number): string[] {
  const words = stripChordsRaw(line);
  if (width(words.trim()) <= max) return [line];
  const at = bestCut(words, width, max);
  if (at === null) return [line];
  // Cut at the end of the word before: a chord over the gap belongs to the
  // next word, so it goes down with it.
  const [left, right] = splitChordLine(line, at);
  return [...breakLine(left.trimEnd(), width, max), ...breakLine(trimLineStart(right), width, max)];
}

/**
 * Break every lyric line of a song wider than `max`. Chords go with their
 * words; section labels, slide breaks and chord lines are left alone, and so is
 * a lyric under a raw chord row, whose columns a break would put out.
 *
 * `from` gives, for each line of the new text, the line it came from, so
 * whatever is kept per line (Call and Response roles) can follow. Text with
 * nothing to break comes back as the same string.
 */
export function breakLongLines(
  text: string,
  width: (text: string) => number,
  max: number,
): { text: string; from: number[] } {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  const from: number[] = [];
  lines.forEach((line, i) => {
    const t = line.trim();
    const fixed =
      t === "" ||
      t === "---" ||
      /^\[.+\]$/.test(t) ||
      isChordOnlyLine(line) ||
      isChordRow(line) ||
      (i > 0 && isChordRow(lines[i - 1]));
    for (const part of fixed ? [line] : breakLine(line, width, max)) {
      out.push(part);
      from.push(i);
    }
  });
  return { text: out.length === lines.length ? text : out.join("\n"), from };
}
