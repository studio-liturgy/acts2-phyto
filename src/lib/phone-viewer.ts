// The phone gathering view's data: the shapes callers map onto, and the
// viewer's saved preferences. Kept out of components/PhoneViewer so that file
// exports only components, which React Fast Refresh needs.
import { parseChordLine, type SongChords } from "@/lib/chords";
import { stack } from "@/lib/multiling";

// ---------------------------------------------------------------------------
// Public shapes — the minimal set/slide the viewer needs, so callers can map
// either a raw Supabase row or a local `Set` onto it.
// ---------------------------------------------------------------------------

export interface PhoneSlide {
  id?: string;
  kind: string;
  title?: string;
  lines?: string[];
  section?: string;
  /** Songs: opens an unnamed section (see Slide). */
  sectionStart?: boolean;
  reference?: string;
  imageUrl?: string;
  videoUrl?: string;
  youtubeId?: string;
  videoSource?: "youtube" | "file" | "url";
  /** Message-only (kind === "point"): the point layout + its attribution. */
  pointType?: "quote" | "bullets" | "statement";
  attribution?: string;
  listStyle?: "bullets" | "numbers";
  /** Scripture-only: which import this verse came from (for grouping). */
  importIndex?: number;
  /** Scripture: one verse text per bible version, and each version's own
   *  (localized) reference. See PhoneSet.versions. */
  linesByVersion?: Record<string, string>;
  referencesByVersion?: Record<string, string>;
  /** Media: section dividers (see Slide). */
  sectionAfter?: string;
  sectionBefore?: string;
  /** Multilanguage songs: every language's line, and the language of each
   *  entry in `lines` (the leader's shown languages). */
  linesByLang?: Record<string, string>;
  lineLangs?: string[];
  /** Call and Response: who reads each line (see Slide.roles). */
  roles?: ("leader" | "people" | null)[];
  roleMarks?: boolean;
  roleAlign?: "left" | "split";
}

export interface PhoneSet {
  id: string;
  title: string;
  /** "song" | "scripture" | "media" */
  type: string;
  slides: PhoneSlide[];
  /** Set by the leader in the song editor; absent = no chords configured. */
  chords?: SongChords;
  /** Scripture: the bible versions to show for each passage, in order (what the
   *  gathering's workspace shows). Absent = render the plain `lines`. */
  versions?: string[];
  /** Multilanguage songs: the language columns, in order, and the ones the
   *  leader shows. Lets a phone pick its own languages. */
  langs?: string[];
  langsShown?: string[];
}

/**
 * A Multilanguage song with the viewer's own choice of languages stacked in
 * `lines` (in column order) instead of the leader's. Anything else, or no
 * choice, comes back as it is.
 */
export function phoneSetForLangs(set: PhoneSet, chosen: string[] | undefined): PhoneSet {
  if (!chosen?.length || !set.langs?.length) return set;
  const order = chosen.filter((l) => set.langs!.includes(l));
  if (!order.length) return set;
  return {
    ...set,
    slides: set.slides.map((s) => {
      if (!s.linesByLang) return s;
      // Each language's own lines stay apart (a slide can hold two rows), as
      // the leader's stacking does.
      const { lines, lineLangs } = stack(s.linesByLang, order);
      return { ...s, lines, lineLangs };
    }),
  };
}

export type FontFamily = "sans" | "serif" | "mono";

export interface ViewerPrefs {
  isDark: boolean;
  fontSize: number;
  fontFamily: FontFamily;
  /** Chords are hidden by default — most people here are singing, not playing. */
  showChords: boolean;
}

/** Whose choices these are: the gathering link's, or the band link's, kept
 *  apart so a musician's larger text and chords don't follow them to the
 *  gathering link. */
export type PrefsScope = "viewer" | "band";

export function loadPrefs(scope: PrefsScope = "viewer"): ViewerPrefs {
  // The band is here for the chords.
  const chordsByDefault = scope === "band";
  try {
    const chords = localStorage.getItem(`phyto-${scope}-chords`);
    return {
      isDark: localStorage.getItem(`phyto-${scope}-dark`) !== "false",
      fontSize: Number(localStorage.getItem(`phyto-${scope}-fontsize`) ?? 1),
      fontFamily: (localStorage.getItem(`phyto-${scope}-fontfamily`) as FontFamily) ?? "sans",
      showChords: chords === null ? chordsByDefault : chords === "true",
    };
  } catch {
    return { isDark: true, fontSize: 1, fontFamily: "sans", showChords: chordsByDefault };
  }
}

export function savePrefs(prefs: ViewerPrefs, scope: PrefsScope = "viewer") {
  try {
    localStorage.setItem(`phyto-${scope}-dark`, String(prefs.isDark));
    localStorage.setItem(`phyto-${scope}-fontsize`, String(prefs.fontSize));
    localStorage.setItem(`phyto-${scope}-fontfamily`, prefs.fontFamily);
    localStorage.setItem(`phyto-${scope}-chords`, String(prefs.showChords));
  } catch {
    // ignore
  }
}

/**
 * A song shows chords on the phone view only when its Chords switch is on in
 * the song editor (the same rule as the catalogue's Chords filter) and its
 * lyrics actually carry chords. Switched off, the chords stay in the lyrics
 * but no viewer sees them, and the Chords toggle is hidden when no song in
 * the gathering qualifies.
 */
export function phoneSetHasChords(set: PhoneSet): boolean {
  if (set.type !== "song") return false;
  if (!set.chords || set.chords.hidden) return false;
  return (set.slides ?? []).some((s) => s.lines?.some((l) => parseChordLine(l).chords.length > 0));
}

/** A musician's own choices for one song on the band link, kept on their
 *  device so a reload (or next week's gathering) brings them back. Each is
 *  kept only once the musician has changed it: the rest follow the song. */
export interface SongChoice {
  key?: string;
  display?: "letters" | "numbers";
  capo?: number;
  /** The song's languages this device reads, in order. */
  langs?: string[];
  /** When it last changed (ms), so the oldest go first past the limit. */
  at: number;
}

const SONG_CHOICES_KEY = "phyto-band-songs-2";
/** The first copy kept the key and letters/numbers whenever anything changed,
 *  which pinned songs to an old key; it's dropped rather than trusted. */
const OLD_SONG_CHOICES_KEY = "phyto-band-songs";
/** Songs remembered; past this, the longest unchanged are forgotten. */
export const SONG_CHOICES_MAX = 300;

export function loadSongChoices(): Record<string, SongChoice> {
  try {
    localStorage.removeItem(OLD_SONG_CHOICES_KEY);
    const raw = JSON.parse(localStorage.getItem(SONG_CHOICES_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/**
 * Keep these songs' choices: a song whose choices changed is stamped now, the
 * rest keep their time, a song given with no choices left is forgotten, and
 * songs not given here stay as they were.
 */
export function saveSongChoices(
  choices: Record<string, Omit<SongChoice, "at">>,
  now = Date.now(),
): void {
  const all = loadSongChoices();
  const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
  for (const [id, given] of Object.entries(choices)) {
    const c = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) as Omit<
      SongChoice,
      "at"
    >;
    if (!Object.keys(c).length) {
      delete all[id];
      continue;
    }
    const { at, ...was } = all[id] ?? { at: 0 };
    all[id] = same(was, c) ? { ...c, at } : { ...c, at: now };
  }
  const kept = Object.entries(all)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, SONG_CHOICES_MAX);
  try {
    localStorage.setItem(SONG_CHOICES_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Full or blocked: the choices last this visit.
  }
}

/** What's live, for a viewer that follows it (the band). */
export interface ViewerLive {
  setId: string | null;
  slideId: string | null;
  /** Which appearance of the slide, when an arrangement repeats a section. */
  slideOcc?: number;
}

/** Where the live slide sits in a set's slides as played, or -1. The exact
 *  appearance is preferred; one that isn't there (the arrangement just
 *  changed) matches the slide's first. */
export function livePosition(
  played: { id?: string }[],
  live: { slideId: string | null; slideOcc?: number } | null,
): number {
  if (!live?.slideId) return -1;
  const at = played.flatMap((s, i) => (s.id === live.slideId ? [i] : []));
  return at[live.slideOcc ?? 0] ?? at[0] ?? -1;
}

/** The link the phone view's QR code carries: the page it's on, minus any
 *  query or hash, so a scan lands on the same /g/<link> the viewer opened. */
export function phoneQrUrl(href: string): string {
  try {
    const u = new URL(href);
    return `${u.origin}${u.pathname}`;
  } catch {
    return href.split(/[?#]/)[0];
  }
}

/** QR colours for the phone view's theme: brand off-white dots on black when
 *  dark, brand ink on white when light (the Share dialog's presets). */
export function phoneQrColors(isDark: boolean): { fg: string; bg: string } {
  return isDark ? { fg: "#F5EFEF", bg: "#000000" } : { fg: "#212121", bg: "#ffffff" };
}

/** Tab bar scroll target that centres the active tab in the strip between the
 *  hamburger and the right edge. Clamped to the scrollable range, so the first
 *  and last few tabs stop at the ends instead of centring. */
export function centeredTabScroll(
  tabLeft: number,
  tabWidth: number,
  viewportWidth: number,
  scrollWidth: number,
): number {
  const max = Math.max(0, scrollWidth - viewportWidth);
  const target = tabLeft + tabWidth / 2 - viewportWidth / 2;
  return Math.min(max, Math.max(0, target));
}
