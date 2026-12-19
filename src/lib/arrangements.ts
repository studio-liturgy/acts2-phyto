// Song arrangements (Settings → Arrangements). Per gathering, a song can be
// played in any order of its sections, with repeats: an arrangement is an
// ordered list of the stable section keys from `groupSlides` ("Chorus#0").
// Removing a section only takes it out of the list (its slides are hidden from
// view in that gathering); the song's content is never touched.
//
// Shared by the presenter grid, live navigation and the phone viewer so they
// all agree on the order.

import {
  groupSlides,
  hiddenSlideIds,
  sectionLabel,
  type SectionSlide,
  type SlideGroup,
} from "./sections";

export type Arrangement = string[];

export interface ArrangedEntry<T extends SectionSlide = SectionSlide> {
  /** The section this entry plays. */
  group: SlideGroup<T>;
  /** Which repeat of this section key this entry is (0 = first). */
  repeat: number;
  /** Unique per entry, for React keys and the pill row. */
  entryKey: string;
}

/** Where a slide sits in the arranged run: its id plus which appearance of
 *  that id it is (a repeated chorus plays the same slide ids twice). */
export interface ArrangedPos {
  slideId: string;
  occ: number;
}

/** The arrangement a song starts from: the written order, minus the sections
 *  hidden with the eye. Never empty: if every key would be dropped (stale hides)
 *  it falls back to every section. */
export function defaultArrangement(slides: SectionSlide[], hiddenKeys: string[] = []): Arrangement {
  const all = groupSlides(slides).map((g) => g.key);
  const hidden = new Set(hiddenKeys);
  const kept = all.filter((k) => !hidden.has(k));
  return kept.length > 0 ? kept : all;
}

// A stored arrangement also lists every section the song had when it was
// saved, each prefixed with SEEN, so a section added to the song later can be
// told apart from one the leader removed. Older builds skip these entries: no
// section key starts with the prefix, so they never match one.
const SEEN = "§seen:";

/** The arrangement as stored: the play order, then a SEEN entry for each of
 *  the song's current sections. */
export function storedArrangement(arrangement: Arrangement, slides: SectionSlide[]): string[] {
  return [...arrangement, ...groupSlides(slides).map((g) => SEEN + g.key)];
}

/** The arrangement to use: the stored one with keys that no longer match a
 *  section dropped (the song was edited) and sections added since it was
 *  saved put in, or the default when nothing stored survives. A new section
 *  plays right after the first appearance of the nearest section written
 *  before it, or first when none of those plays. Arrangements saved without
 *  SEEN entries can't tell new from removed, so they gain nothing. */
export function effectiveArrangement(
  slides: SectionSlide[],
  stored: Arrangement | undefined,
  hiddenKeys: string[] = [],
): Arrangement {
  const written = groupSlides(slides).map((g) => g.key);
  const keys = new Set(written);
  const entries = stored ?? [];
  const seen = new Set(entries.filter((k) => k.startsWith(SEEN)).map((k) => k.slice(SEEN.length)));
  const out = entries.filter((k) => keys.has(k));
  if (out.length === 0) return defaultArrangement(slides, hiddenKeys);
  if (seen.size === 0) return out;
  const playing = new Set(out);
  written.forEach((key, w) => {
    if (seen.has(key) || playing.has(key)) return;
    let at = 0;
    for (let p = w - 1; p >= 0; p--) {
      const i = out.indexOf(written[p]);
      if (i >= 0) {
        at = i + 1;
        break;
      }
    }
    out.splice(at, 0, key);
    playing.add(key);
  });
  return out;
}

/** The arrangement's sections in play order, repeats included. Keys that no
 *  longer match a section are skipped. */
export function arrangedEntries<T extends SectionSlide>(
  slides: T[],
  arrangement: Arrangement,
): ArrangedEntry<T>[] {
  const byKey = new Map(groupSlides(slides).map((g) => [g.key, g]));
  const seen = new Map<string, number>();
  const out: ArrangedEntry<T>[] = [];
  for (const key of arrangement) {
    const group = byKey.get(key);
    if (!group) continue;
    const repeat = seen.get(key) ?? 0;
    seen.set(key, repeat + 1);
    out.push({ group, repeat, entryKey: `${key}@${repeat}` });
  }
  return out;
}

/** The arranged run as slide positions. `occ` counts earlier appearances of the
 *  same slide id, so the second chorus is occ 1. Slides without an id are
 *  skipped (they can't go live). */
export function arrangedSequence(slides: SectionSlide[], arrangement: Arrangement): ArrangedPos[] {
  const occ = new Map<string, number>();
  const out: ArrangedPos[] = [];
  for (const e of arrangedEntries(slides, arrangement)) {
    for (const { slide } of e.group.items) {
      if (!slide.id) continue;
      const n = occ.get(slide.id) ?? 0;
      occ.set(slide.id, n + 1);
      out.push({ slideId: slide.id, occ: n });
    }
  }
  return out;
}

/** The position one step forward (+1) or back (-1) from `current` in the
 *  arranged run, or null at either end. When `current` isn't in the run (the
 *  live slide's section was removed meanwhile), it steps to the nearest
 *  arranged slide by written order, the way the eye skips hidden slides. */
export function stepArranged(
  slides: SectionSlide[],
  seq: ArrangedPos[],
  current: ArrangedPos,
  dir: 1 | -1,
): ArrangedPos | null {
  const i = seq.findIndex((p) => p.slideId === current.slideId && p.occ === current.occ);
  if (i >= 0) return seq[i + dir] ?? null;
  // Same slide, other repeat (occ out of range after an edit): step from its
  // last/first appearance.
  const same = seq.map((p, j) => (p.slideId === current.slideId ? j : -1)).filter((j) => j >= 0);
  if (same.length > 0) {
    const j = dir === 1 ? same[same.length - 1] : same[0];
    return seq[j + dir] ?? null;
  }
  const written = new Map(slides.map((s, j) => [s.id, j]));
  const at = written.get(current.slideId);
  if (at === undefined) return null;
  if (dir === 1) return seq.find((p) => (written.get(p.slideId) ?? -1) > at) ?? null;
  for (let j = seq.length - 1; j >= 0; j--) {
    if ((written.get(seq[j].slideId) ?? Infinity) < at) return seq[j];
  }
  return null;
}

/** The desktop presenter's Next / Previous inside the live set (keyboard,
 *  foot pedal or clicker): through `arrangement` when the set plays one (an
 *  arranged song, repeats included), otherwise the written order, skipping
 *  slides in the sections hidden with the eye. Null at either end. */
export function stepInSet(
  slides: SectionSlide[],
  current: ArrangedPos,
  dir: 1 | -1,
  arrangement: Arrangement | null,
  hiddenKeys: string[] = [],
): ArrangedPos | null {
  if (arrangement) return stepArranged(slides, arrangedSequence(slides, arrangement), current, dir);
  const hidden = hiddenSlideIds(slides, hiddenKeys);
  let j = slides.findIndex((s) => s.id === current.slideId) + dir;
  while (j >= 0 && j < slides.length && hidden.has(slides[j].id ?? "")) j += dir;
  const id = slides[j]?.id;
  return id ? { slideId: id, occ: 0 } : null;
}

/** 1-based place of `current` in the arranged run, or null when it isn't in it. */
export function arrangedPlace(seq: ArrangedPos[], current: ArrangedPos): number | null {
  const i = seq.findIndex((p) => p.slideId === current.slideId && p.occ === current.occ);
  return i >= 0 ? i + 1 : null;
}

/** Remove the entry at `index`. Null when it's the last one: a song keeps at
 *  least one section, the same rule as hiding with the eye. */
export function removeEntry(arrangement: Arrangement, index: number): Arrangement | null {
  if (arrangement.length <= 1 || index < 0 || index >= arrangement.length) return null;
  return arrangement.filter((_, i) => i !== index);
}

/** Move the entry at `from` so it lands at `to`. */
export function moveEntry(arrangement: Arrangement, from: number, to: number): Arrangement {
  if (from === to || from < 0 || from >= arrangement.length) return arrangement;
  const next = arrangement.slice();
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
}

/** Add a section to the end (repeats allowed). */
export function addEntry(arrangement: Arrangement, key: string): Arrangement {
  return [...arrangement, key];
}

export interface SectionOption {
  key: string;
  label: string;
  /** Written position of the section (0-based), for its colour. */
  index: number;
}

/** The song's written sections as pill/menu options. A label the song uses
 *  twice gets its number ("Chorus", "Chorus (2)") so the two stay apart;
 *  names come from `sectionLabel`. */
export function sectionOptions(slides: SectionSlide[]): SectionOption[] {
  const groups = groupSlides(slides);
  const bases = groups.map((g) => sectionLabel(g.section));
  const total = new Map<string, number>();
  for (const b of bases) total.set(b, (total.get(b) ?? 0) + 1);
  const seen = new Map<string, number>();
  return groups.map((g, index) => {
    const base = bases[index];
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: g.key, label: (total.get(base) ?? 0) > 1 ? `${base} (${n})` : base, index };
  });
}

/** True when the arrangement is just the written order with nothing removed or
 *  repeated, so there's no need to store it. */
export function isWrittenOrder(slides: SectionSlide[], arrangement: Arrangement): boolean {
  const all = groupSlides(slides).map((g) => g.key);
  return all.length === arrangement.length && all.every((k, i) => k === arrangement[i]);
}

/** Scripture and message sets aren't reordered in a gathering, only trimmed:
 *  their "arrangement" is the written sections minus the hidden ones. */
export function visibleSections(slides: SectionSlide[], hiddenKeys: string[] = []): Arrangement {
  const hidden = new Set(hiddenKeys);
  return groupSlides(slides)
    .map((g) => g.key)
    .filter((k) => !hidden.has(k));
}

/** The hidden keys that leave just `visible` showing. */
export function hiddenFromVisible(slides: SectionSlide[], visible: Arrangement): string[] {
  const keep = new Set(visible);
  return groupSlides(slides)
    .map((g) => g.key)
    .filter((k) => !keep.has(k));
}

/** True when a set plays differently in this gathering from how it's written:
 *  a song's arrangement (sections hidden with the old eye count, as they seed
 *  it), or a scripture or message with a section taken out. */
export function isAdjusted(
  kind: string,
  slides: SectionSlide[],
  stored: Arrangement | undefined,
  hiddenKeys: string[] = [],
): boolean {
  if (kind === "song") {
    if (groupSlides(slides).length === 0) return false;
    return !isWrittenOrder(slides, effectiveArrangement(slides, stored, hiddenKeys));
  }
  if (kind === "scripture" || kind === "message") {
    const keys = new Set(groupSlides(slides).map((g) => g.key));
    return hiddenKeys.some((k) => keys.has(k));
  }
  return false;
}
