// The musician's chord chart: a song laid out the way it's being played, so
// the person leading (and the band) can follow chords hands free.
//
// The chart lists the song's sections in play order (the gathering's
// arrangement, repeats included, hidden sections dropped: the same order the
// remote steps through), and tags every slide with the id and occurrence the
// live state uses. That is what lets the chart find the live slide, highlight
// it and keep it in view as the slides move on.

import { arrangedEntries, effectiveArrangement } from "./arrangements";
import { guessKey, hasChords, transposeLyrics, type ChordDisplay } from "./chords";
import { sectionLabel } from "./sections";
import type { Set as PhytoSet, Slide } from "./types";

export interface ChartSlide {
  slideId: string;
  /** Which appearance of this slide id in the play order (0 = first). */
  occ: number;
  /** Raw lyric lines, chords still inline. */
  lines: string[];
}

export interface ChartBlock {
  /** Unique per section play ("Chorus#0@1" = the second chorus). */
  entryKey: string;
  /** The section's name, or null for lines before any section. */
  label: string | null;
  slides: ChartSlide[];
}

/** A song's sections in play order, each with its slides. */
export function chordChartBlocks(
  slides: Slide[],
  arrangement?: string[],
  hidden?: string[],
): ChartBlock[] {
  const occ = new Map<string, number>();
  const out: ChartBlock[] = [];
  for (const e of arrangedEntries(slides, effectiveArrangement(slides, arrangement, hidden))) {
    const block: ChartBlock = {
      entryKey: e.entryKey,
      label: e.group.section === null ? null : sectionLabel(e.group.section),
      slides: [],
    };
    for (const { slide } of e.group.items) {
      if (!slide.id) continue;
      const n = occ.get(slide.id) ?? 0;
      occ.set(slide.id, n + 1);
      block.slides.push({ slideId: slide.id, occ: n, lines: slide.lines ?? [] });
    }
    if (block.slides.length) out.push(block);
  }
  return out;
}

/** Where the live slide sits in the chart, as [block, slide] indices, or null
 *  when it isn't in this song. The exact appearance is preferred; a slide id
 *  alone (a live state with no occurrence) matches its first appearance. */
export function liveChartPos(
  blocks: ChartBlock[],
  live: { slideId: string | null | undefined; occ?: number },
): [number, number] | null {
  if (!live.slideId) return null;
  const occ = live.occ ?? 0;
  let first: [number, number] | null = null;
  for (let b = 0; b < blocks.length; b++) {
    for (let s = 0; s < blocks[b].slides.length; s++) {
      const sl = blocks[b].slides[s];
      if (sl.slideId !== live.slideId) continue;
      if (sl.occ === occ) return [b, s];
      first ??= [b, s];
    }
  }
  return first;
}

/** How a chart shows its chords: the key they're written in, the key and
 *  mode to show them in. A viewer's own choice overrides the song's, on their
 *  screen only. */
export interface ChartChords {
  writtenKey: string;
  key: string;
  display: ChordDisplay;
}

/** The chord view for a song, or null when it has no chords to show (none
 *  typed, or switched off by the leader). */
export function chartChords(
  set: Pick<PhytoSet, "chords" | "slides">,
  override?: { key?: string; display?: ChordDisplay },
): ChartChords | null {
  if (set.chords?.hidden) return null;
  const text = set.slides.flatMap((s) => s.lines ?? []).join("\n");
  if (!hasChords(text)) return null;
  const writtenKey = set.chords?.key ?? guessKey(text) ?? "C";
  return {
    writtenKey,
    key: override?.key ?? writtenKey,
    display: override?.display ?? set.chords?.display ?? "letters",
  };
}

/** A line as the chart shows it: moved to the viewer's key. */
export function chartLine(line: string, chords: ChartChords | null): string {
  if (!chords || chords.key === chords.writtenKey) return line;
  return transposeLyrics(line, chords.writtenKey, chords.key);
}
