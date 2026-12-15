import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { QRCodeSVG } from "qrcode.react";
import { ChordLine } from "@/components/ChordLine";
import { ThemeToggle } from "@/components/ThemeToggle";
import { TapRange } from "@/components/TapRange";
import {
  capoShapeKey,
  guessKey,
  keyChoices,
  keyName,
  sameKey,
  stripChords,
  transposeLyrics,
  type SongChords,
} from "@/lib/chords";
import { groupSlides, hiddenSlideIndices, opensSection } from "@/lib/sections";
import { arrangedEntries, effectiveArrangement } from "@/lib/arrangements";
import { withLead, type LeadBySet } from "@/lib/lead-chords";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { renderInline } from "@/lib/inline-format";
import { MAX_SHOWN_LANGS, shownLangs } from "@/lib/multiling";
import { cjkSerifStack, isLangCode, langDef, serifBaseStack, type LangCode } from "@/lib/langs";
import { startsRoleRun, type Role } from "@/lib/song-roles";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChevronDown, Pencil, Plus, X } from "lucide-react";
import {
  loadPrefs,
  centeredTabScroll,
  livePosition,
  loadSongChoices,
  saveSongChoices,
  phoneQrColors,
  phoneQrUrl,
  phoneSetForLangs,
  phoneSetHasChords,
  savePrefs,
  type FontFamily,
  type PhoneSet,
  type PhoneSlide,
  type PrefsScope,
  type ViewerLive,
  type ViewerPrefs,
} from "@/lib/phone-viewer";
import { youtubePosterUrl } from "@/lib/media-preload";
import { VideoLayer } from "@/components/SlideView";
import type { StoreApi } from "zustand/vanilla";
import type { LiveState } from "@/lib/types";
import type { VideoClock } from "@/lib/video-time";
import { moveSwipe, startSwipe, swipeStep, type SwipeTrack } from "@/lib/set-swipe";

/** QR overlay fade, in and out. */
const QR_FADE_MS = 200;

/** The font circles' letters, as on the remote's Template settings. */
const FONT_SHORT: Record<FontFamily, { label: string; short: string }> = {
  sans: { label: "Sans", short: "Sa" },
  serif: { label: "Serif", short: "Se" },
  mono: { label: "Mono", short: "Mo" },
};
/** Settings menu open/close animation (matches the duration-150 class). */
const MENU_ANIM_MS = 150;

/** Following: where the live slide sits once it has scrolled into place, this
 *  share of the way down, so what was just sung stays in sight above it and
 *  the next lines are in view below. */
const LIVE_AT = 0.18;

// The phone gathering view, as a self-contained presentational component.
// Three surfaces render it identically:
//   · /g/<token> — congregants, fed by Supabase rows.
//   · the presenter's "mobile" preview — the leader, fed by local library data.
//   · /band/<slug> — the musicians, fed by the room, following the live slide.
// Keeping one component is what makes the preview a faithful mirror.

/** One passage (a run of verses) as it reads in each shown version: its
 *  reference and the verses joined, per version, skipping versions the run has
 *  no text for. */
function passageByVersion(
  run: PhoneSlide[],
  versions: string[],
): { version: string; ref?: string; text: string }[] {
  const out: { version: string; ref?: string; text: string }[] = [];
  for (const v of versions) {
    const text = run
      .map((s) => s.linesByVersion?.[v]?.trim() ?? "")
      .filter(Boolean)
      .join(" ");
    if (!text) continue;
    out.push({ version: v, ref: run[0]?.referencesByVersion?.[v] ?? run[0]?.reference, text });
  }
  return out;
}

const FONT_FAMILY_CSS: Record<FontFamily, string> = {
  sans: "ui-sans-serif, system-ui, sans-serif",
  // Chinese lines get phyto's own Chinese serif (see serifBaseStack).
  serif: serifBaseStack("Georgia, serif"),
  mono: "'Space Mono', monospace",
};

// Baseline reading-text size (in rem) before the viewer's font-size slider is applied.
const BASE_FONT_REM = 1.5;

const setHasChords = phoneSetHasChords;

/** Every lyric line of a set, joined — the input `guessKey` needs when a song
 *  has chords but was never given an explicit key in the editor. */
function allLines(set: PhoneSet): string {
  return (set.slides ?? []).flatMap((s) => s.lines ?? []).join("\n");
}

/** The key a set's chords are actually written in: the editor's own, or a
 *  guess from the chords themselves when the leader never set one. This is
 *  the baseline a viewer's own transpose choice moves away from. */
function setWrittenKey(set: PhoneSet): string {
  return set.chords?.key ?? guessKey(allLines(set)) ?? "C";
}

// ---------------------------------------------------------------------------
// Root component
// ---------------------------------------------------------------------------

export function PhoneViewer({
  sets,
  hiddenBySet = {},
  arrangementsBySet = {},
  leadBySet = NO_LEAD,
  onLeadChange,
  embedded = false,
  showSettings = true,
  activeId,
  onActiveChange,
  onChordChange,
  onEditSet,
  alwaysShowChords = false,
  prefs: controlledPrefs,
  onPrefsChange,
  onAddSet,
  menuExtra,
  bare = false,
  live,
  prefsScope = "viewer",
  video,
  onPick,
  qrUrl,
}: {
  /** Following, for the leader: a tap on a slide puts it live (its set, the
   *  slide, and which time through an arranged song it is). */
  onPick?: (setId: string, slideId: string, occ: number) => void;
  /** What the menu's QR code carries, when not this page (the leader's
   *  remote shows the band link). */
  qrUrl?: string;
  /** Following: the live video's play / pause, and where the one with the
   *  sound is, so this phone plays it along, muted and in step. */
  video?: LiveVideo;
  /** Follow the live slide: its set opens as it goes live, and the slide is
   *  highlighted and kept in view. Null = following, nothing live yet. Left
   *  out, the viewer only goes where it's taken. */
  live?: ViewerLive | null;
  /** Whose saved display prefs to use. */
  prefsScope?: PrefsScope;
  /** One set with no tab bar and no menu (the set editor's Phone tab). */
  bare?: boolean;
  /** The leader's own live gathering, signed in: a + after the last tab adds
   *  a set on the fly. */
  onAddSet?: () => void;
  /** More of the phone menu, under QR Code (the live link: account, Edit). */
  menuExtra?: ReactNode;
  sets: PhoneSet[];
  /** Stable section keys hidden by the leader, keyed by set id. Those sections
   *  are dropped from the rendered content — the same hiding the presenter does. */
  hiddenBySet?: Record<string, string[]>;
  /** Song arrangements (ordered section keys, repeats allowed), keyed by set
   *  id. A song with one plays in that order instead of the hiding above. */
  arrangementsBySet?: Record<string, string[]>;
  /** The leader's key and capo per song (lib/lead-chords.ts): every song
   *  starts on them. A viewer's own pick stays theirs until they Reset it. */
  leadBySet?: LeadBySet;
  /** The leader's own band views: the key and capo pickers set the leader's
   *  key and capo for everyone (the whole map, changed), not this device's. */
  onLeadChange?: (bySet: LeadBySet) => void;
  /** Rendered inside the presenter as a preview: fill the parent (not the whole
   *  screen) and don't touch document-level title/background. */
  embedded?: boolean;
  /** Show the hamburger settings menu. The presenter preview turns this off. */
  showSettings?: boolean;
  /** Drive the active tab from the outside (e.g. the presenter's set list).
   *  When it changes, the viewer follows. */
  activeId?: string | null;
  /** Called whenever the active set changes from inside (tab tap / swipe), so
   *  the caller can keep its own selection in sync. */
  onActiveChange?: (setId: string) => void;
  /** When provided, chord key/display changes are written back to the actual
   *  set through this callback (and persist for everyone) instead of staying a
   *  per-viewer override. The presenter preview passes this. */
  onChordChange?: (setId: string, patch: { key?: string; display?: "letters" | "numbers" }) => void;
  /** When provided, hovering the set body reveals a pencil that calls this with
   *  the active set id (the presenter preview uses it to open the editor). */
  onEditSet?: (setId: string) => void;
  /** Controlled display prefs. When provided (with onPrefsChange), an external
   *  panel drives the same prefs this view renders with (the presenter preview
   *  uses this); otherwise the view keeps its own prefs. */
  prefs?: ViewerPrefs;
  onPrefsChange?: (prefs: ViewerPrefs) => void;
  /** The leader's own preview (the phone gathering's Phone view): a song with
   *  chords switched on always shows them, whatever this device's viewer
   *  toggle says. The stored toggle is left untouched for /g. */
  alwaysShowChords?: boolean;
}) {
  const following = live !== undefined;
  const liveSetId = sets.find((s) => s.id === live?.setId)?.id ?? null;
  // A musician (following, with nothing to tap): once they open another set
  // or scroll away, they stay where they are until they choose to follow
  // again. The leader's own band view, which drives, keeps following.
  const holdsPlace = following && !onPick;
  const [tracking, setTracking] = useState(true);
  const onLive = following && (!holdsPlace || tracking);
  const firstId = activeId ?? liveSetId ?? sets[0]?.id ?? null;
  const [activeSetId, setActiveSetId] = useState<string | null>(firstId);
  const [activeTabId, setActiveTabId] = useState<string | null>(firstId);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuClosing, setMenuClosing] = useState(false);
  const menuTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrShown, setQrShown] = useState(false);
  const qrTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Prefs are internal by default, or driven from outside when controlled.
  const [internalPrefs, setInternalPrefs] = useState<ViewerPrefs>(() => loadPrefs(prefsScope));
  const prefs = controlledPrefs ?? internalPrefs;
  const setPrefs = (updater: ViewerPrefs | ((p: ViewerPrefs) => ViewerPrefs)) => {
    const next = typeof updater === "function" ? updater(prefs) : updater;
    if (onPrefsChange) onPrefsChange(next);
    else setInternalPrefs(next);
  };
  // A viewer's own transpose/letters-numbers/capo choice, kept per set so
  // flipping between tabs and back doesn't lose it. Deliberately not persisted.
  // The band keeps them, per song, on the musician's device.
  // The leader's own band views keep nothing here: their key and capo are the
  // leader's, saved on the gathering.
  const rememberChoices = prefsScope === "band" && !onChordChange && !onLeadChange;
  const [saved] = useState(() => (rememberChoices ? loadSongChoices() : {}));
  const [chordOverrides, setChordOverrides] = useState<Record<string, ChordOverride>>(() =>
    Object.fromEntries(
      Object.entries(saved).flatMap(([id, c]) =>
        // A capo of 0 counts: no capo, while the leader plays with one.
        c.key !== undefined || c.display !== undefined || c.capo !== undefined
          ? [[id, { key: c.key, display: c.display, capo: c.capo }]]
          : [],
      ),
    ),
  );
  const menuRef = useRef<HTMLDivElement>(null);
  const tabBarRef = useRef<HTMLDivElement>(null);
  // The set's words scroll on their own; a new set starts at its top.
  const contentRef = useRef<HTMLDivElement>(null);
  const swipe = useRef<SwipeTrack | null>(null);

  useEffect(() => {
    savePrefs(prefs, prefsScope);
  }, [prefs, prefsScope]);

  // Select a set from inside (tab tap / swipe), reporting back to the caller.
  const selectSet = (id: string) => {
    if (holdsPlace) setTracking(id === liveSetId);
    setActiveSetId(id);
    setActiveTabId(id);
    onActiveChange?.(id);
  };

  // Follow the externally controlled active id (e.g. the presenter's set list).
  useEffect(() => {
    if (activeId && activeId !== activeSetId && sets.some((s) => s.id === activeId)) {
      setActiveSetId(activeId);
      setActiveTabId(activeId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  // Keep the active set valid as the set list changes (tabs added/removed).
  useEffect(() => {
    setActiveSetId((prev) => {
      const next = prev && sets.some((s) => s.id === prev) ? prev : (sets[0]?.id ?? null);
      setActiveTabId(next);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sets.map((s) => s.id).join("|")]);

  // Following: the set that goes live opens, unless a musician has gone
  // elsewhere (see holdsPlace).
  useEffect(() => {
    if (!liveSetId || !onLive) return;
    setActiveSetId(liveSetId);
    setActiveTabId(liveSetId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSetId]);

  useEffect(() => {
    if (!tabBarRef.current) return;
    const idx = sets.findIndex((s) => s.id === activeTabId);
    if (idx < 0) return;
    const buttons = tabBarRef.current.querySelectorAll("button");
    const activeButton = buttons[idx] as HTMLElement | undefined;
    if (activeButton) {
      const bar = tabBarRef.current;
      const buttonRect = activeButton.getBoundingClientRect();
      const containerRect = bar.getBoundingClientRect();
      const relativeLeft = buttonRect.left - containerRect.left + bar.scrollLeft;
      bar.scrollTo({
        left: centeredTabScroll(relativeLeft, buttonRect.width, bar.clientWidth, bar.scrollWidth),
        behavior: "smooth",
      });
    }
  }, [activeTabId, sets]);

  // Only the standalone viewer paints the document background; the embedded
  // preview must leave the presenter's own page chrome alone.
  useEffect(() => {
    if (embedded) return;
    const bg = prefs.isDark ? "#000000" : "#ffffff";
    document.documentElement.style.backgroundColor = bg;
    document.body.style.backgroundColor = bg;
    return () => {
      document.documentElement.style.backgroundColor = "";
      document.body.style.backgroundColor = "";
    };
  }, [prefs.isDark, embedded]);

  // Menu close plays the exit animation, then unmounts.
  const closeMenu = () => {
    if (menuTimer.current) clearTimeout(menuTimer.current);
    setMenuClosing(true);
    menuTimer.current = setTimeout(() => {
      setMenuOpen(false);
      setMenuClosing(false);
    }, MENU_ANIM_MS);
  };
  const toggleMenu = () => {
    if (menuOpen && !menuClosing) {
      closeMenu();
      return;
    }
    if (menuTimer.current) clearTimeout(menuTimer.current);
    setMenuClosing(false);
    setMenuOpen(true);
  };
  useEffect(
    () => () => {
      if (menuTimer.current) clearTimeout(menuTimer.current);
    },
    [],
  );

  // Close menu on outside click
  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeMenu();
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpen]);

  // QR overlay fades in and out: mount first, then raise opacity on the next
  // frame; on close, drop opacity and unmount once the fade has run.
  const openQr = () => {
    if (qrTimer.current) clearTimeout(qrTimer.current);
    setQrOpen(true);
    requestAnimationFrame(() => requestAnimationFrame(() => setQrShown(true)));
  };
  const closeQr = () => {
    setQrShown(false);
    if (qrTimer.current) clearTimeout(qrTimer.current);
    qrTimer.current = setTimeout(() => setQrOpen(false), QR_FADE_MS);
  };
  useEffect(
    () => () => {
      if (qrTimer.current) clearTimeout(qrTimer.current);
    },
    [],
  );

  // Esc closes the QR overlay (a tap anywhere closes it too).
  useEffect(() => {
    if (!qrOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeQr();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [qrOpen]);

  const activeIdx = sets.findIndex((s) => s.id === activeSetId);
  const activeSet = sets[activeIdx] ?? sets[0] ?? null;
  const shownSetId = activeSet?.id ?? null;
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [shownSetId]);

  // Following: glide the live slide into place as it changes. A set just
  // opened jumps there with no glide.
  const liveHere = !!live && live.setId === shownSetId;
  const liveKey = liveHere ? `${live.slideId}:${live.slideOcc ?? 0}` : null;
  const placedSet = useRef<string | null>(null);
  // Scrolled by hand since the last slide: left where it is.
  const handScrolled = useRef(false);
  const placeLive = (behavior: ScrollBehavior) => {
    const box = contentRef.current;
    const el = box?.querySelector('[aria-current="true"]');
    if (!box || !el) return;
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTo({ top: Math.max(0, top - box.clientHeight * LIVE_AT), behavior });
  };
  useEffect(() => {
    if (!onLive) return;
    handScrolled.current = false;
    placeLive(placedSet.current === shownSetId ? "smooth" : "instant");
    placedSet.current = shownSetId;
  }, [onLive, liveKey, shownSetId]);
  // A drag of more than a few pixels, or the wheel, is the musician's own
  // scrolling (a tap isn't).
  const touchY = useRef<number | null>(null);
  const scrolledByHand = () => {
    handScrolled.current = true;
    if (holdsPlace) setTracking(false);
  };
  // Anything that moves the words under it (pictures loading, the text size,
  // chords, an edit) puts the live slide back in place.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!following || !bodyRef.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (!handScrolled.current) placeLive("instant");
    });
    ro.observe(bodyRef.current);
    return () => ro.disconnect();
  }, [following]);

  // Multilanguage songs: this phone's own choice of languages, per song, for
  // this visit. Until it picks, it reads what the leader shows.
  const [langChoice, setLangChoice] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      Object.entries(saved).flatMap(([id, c]) => (c.langs?.length ? [[id, c.langs]] : [])),
    ),
  );
  useEffect(() => {
    if (!rememberChoices) return;
    const ids = new Set([...Object.keys(chordOverrides), ...Object.keys(langChoice)]);
    saveSongChoices(
      Object.fromEntries(
        [...ids].map((id) => [id, { ...chordOverrides[id], langs: langChoice[id] }]),
      ),
    );
  }, [rememberChoices, chordOverrides, langChoice]);
  const activeLangs = activeSet?.langs ?? [];
  // A remembered choice only counts the languages the song still has.
  const savedLangs = (activeSet && langChoice[activeSet.id]) || [];
  const keptLangs = savedLangs.filter((l) => activeLangs.includes(l));
  const activeChosen = !activeSet
    ? []
    : keptLangs.length
      ? keptLangs
      : (shownLangs(
          activeLangs as LangCode[],
          activeSet.langsShown as LangCode[] | undefined,
        ) as string[]);
  const toggleLang = (code: string) => {
    if (!activeSet) return;
    const on = activeChosen.includes(code);
    if (on && activeChosen.length === 1) return;
    if (!on && activeChosen.length >= MAX_SHOWN_LANGS) return;
    const next = on ? activeChosen.filter((l) => l !== code) : [...activeChosen, code];
    setLangChoice((c) => ({ ...c, [activeSet.id]: next }));
  };

  // When chord changes write back to the set (presenter preview), the set is the
  // single source of truth — ignore the per-viewer overrides so the controls
  // always show what the set actually stores.
  const persistChords = !!onChordChange;

  // A song's chord view: the leader's key and capo for it (else the song's
  // own key and no capo), unless this viewer has picked their own.
  const leadsBand = !!onLeadChange;
  const leadOf = (set: PhoneSet) => (persistChords ? undefined : leadBySet[set.id]);
  const chordConfigOf = (set: PhoneSet | null): ActiveChordConfig | null => {
    if (!set || !setHasChords(set)) return null;
    const writtenKey = setWrittenKey(set);
    const override = persistChords ? undefined : chordOverrides[set.id];
    // The leader's own view shows the leader's key and capo, nothing else.
    const own = leadsBand ? undefined : override;
    const lead = leadOf(set);
    const key = own?.key ?? lead?.key ?? writtenKey;
    const display = override?.display ?? set.chords?.display ?? "letters";
    // A capo is never written back to the set, and only means anything for
    // letters: numbers read the same with or without one.
    const capoChoice = persistChords ? 0 : (own?.capo ?? lead?.capo ?? 0);
    const capo = display !== "letters" ? 0 : capoChoice;
    return {
      capoChoice,
      writtenKey,
      key,
      display,
      minor: !!set.chords?.minor,
      capo,
      // What the chords are drawn in: the capo's shapes, else the key itself.
      shapeKey: capoShapeKey(key, capo),
    };
  };
  const activeChordConfig = chordConfigOf(activeSet);
  const nextSet = following ? (sets[activeIdx + 1] ?? null) : null;
  const nextChords = chordConfigOf(nextSet);

  // Chords follow the viewer's Show/Hide choice in every context — the g view's
  // hamburger and the presenter's settings panel both drive prefs.showChords,
  // except the leader's own phone preview, which always shows them.
  const showChords = alwaysShowChords || prefs.showChords;
  const chordPillsOff = activeChordConfig?.display !== "letters";

  const setActiveChordOverride = (patch: Partial<ChordOverride>) => {
    if (!activeSet || !activeChordConfig) return;
    if (persistChords) {
      const { key, display } = patch;
      onChordChange!(activeSet.id, { key, display });
      return;
    }
    // The leader's own band view: the key and capo are the leader's.
    if (onLeadChange && (patch.key !== undefined || patch.capo !== undefined)) {
      onLeadChange(
        withLead(
          leadBySet,
          activeSet.id,
          patch.key !== undefined ? { key: patch.key } : { capo: patch.capo },
          activeChordConfig.writtenKey,
        ),
      );
      return;
    }
    // Only what the musician changes is theirs; the rest keeps following the
    // leader (the leader's key and capo, else the song's own as the leader
    // edits it). Picking that value again hands the choice back.
    const lead = leadOf(activeSet);
    const own: ChordOverride = {
      key: lead?.key ?? activeChordConfig.writtenKey,
      display: activeSet.chords?.display ?? "letters",
      capo: lead?.capo ?? 0,
    };
    setChordOverrides((prev) => {
      const next: ChordOverride = { ...prev[activeSet.id], ...patch };
      for (const f of ["key", "display", "capo"] as const) {
        if (f in patch && patch[f] === own[f]) delete next[f];
      }
      return { ...prev, [activeSet.id]: next };
    });
  };

  // A musician on their own key or capo for this song: Reset puts it back on
  // the leader's, after asking. Placeholder copy and layout.
  // In the leader's own view, Reset puts the song back on its own key with
  // no capo, for everyone following.
  const activeOwn = activeSet ? chordOverrides[activeSet.id] : undefined;
  const activeLead = activeSet ? leadOf(activeSet) : undefined;
  const canReset =
    following &&
    !persistChords &&
    !!activeChordConfig &&
    (leadsBand
      ? activeLead?.key !== undefined || activeLead?.capo !== undefined
      : activeOwn?.key !== undefined || activeOwn?.capo !== undefined);
  const [askReset, setAskReset] = useState(false);
  const resetChords = (() => {
    if (!activeChordConfig) return "";
    const key = leadsBand ? undefined : activeLead?.key;
    const capo = leadsBand ? 0 : (activeLead?.capo ?? 0);
    const name = keyName(key ?? activeChordConfig.writtenKey, activeChordConfig.minor);
    return capo ? `${name}, capo ${capo}` : `${name}, no capo`;
  })();
  const resetToLeader = () => {
    if (!activeSet) return;
    const id = activeSet.id;
    if (onLeadChange) {
      const { [id]: _dropped, ...rest } = leadBySet;
      onLeadChange(rest);
      return;
    }
    setChordOverrides((prev) => {
      const { key: _key, capo: _capo, ...rest } = prev[id] ?? {};
      return { ...prev, [id]: rest };
    });
  };

  const themeClasses = prefs.isDark ? "bg-black text-white" : "bg-white text-black";
  const borderClass = prefs.isDark ? "border-white/10" : "border-black/10";
  const mutedClass = prefs.isDark ? "text-white/40" : "text-black/40";

  return (
    <div
      // The visible screen exactly (100dvh, not 100vh, which on a phone runs
      // under the browser's bar): a short set has nothing to scroll. Standalone,
      // it clears the status bar (the app draws the page under it; browsers
      // report 0).
      className={`flex flex-col ${
        embedded ? "h-full" : "h-[100dvh] pt-[env(safe-area-inset-top,0px)]"
      } ${themeClasses}`}
      style={{
        fontFamily: FONT_FAMILY_CSS[prefs.fontFamily],
        fontSize: `${prefs.fontSize * BASE_FONT_REM}rem`,
      }}
    >
      {/* Tab bar (hidden for a single set shown bare, as in the set editor). */}
      {!bare && (
        <div className={`relative flex shrink-0 items-stretch border-b ${borderClass}`}>
          {/* Hamburger — hidden in the presenter preview. */}
          {showSettings && (
            <div ref={menuRef} className="relative shrink-0">
              <button
                onClick={toggleMenu}
                className={`flex h-full items-center px-4 ${mutedClass} hover:text-inherit`}
                aria-label="Settings"
              >
                <span className="flex flex-col gap-[5px]">
                  <span className={`block h-[2px] w-5 ${prefs.isDark ? "bg-white" : "bg-black"}`} />
                  <span className={`block h-[2px] w-5 ${prefs.isDark ? "bg-white" : "bg-black"}`} />
                  <span className={`block h-[2px] w-5 ${prefs.isDark ? "bg-white" : "bg-black"}`} />
                </span>
              </button>

              {/* Settings overlay: opens and closes like the app's dropdown menus
                  (fade + slight zoom + slide from the hamburger). */}
              {menuOpen && (
                <div
                  className={`absolute left-0 top-full z-50 mt-1 w-[192px] origin-top-left rounded-2xl border p-4 shadow-xl duration-150 ${
                    menuClosing
                      ? "animate-out fade-out-0 zoom-out-95 slide-out-to-top-2 fill-mode-forwards"
                      : "animate-in fade-in-0 zoom-in-95 slide-in-from-top-2"
                  } ${
                    prefs.isDark
                      ? "dark border-white/10 bg-neutral-900 text-white"
                      : "border-black/10 bg-white text-black"
                  }`}
                  style={{ fontFamily: "'Space Mono', monospace", fontSize: "1rem" }}
                >
                  <ViewerSettings
                    prefs={prefs}
                    setPrefs={setPrefs}
                    hasChords={sets.some((s) => setHasChords(s))}
                    dark={prefs.isDark}
                  />
                  {/* QR Code: phone menu only (not the presenter's settings panel). */}
                  <button
                    onClick={() => {
                      // Menu stays put while the QR fades in over it, then goes.
                      openQr();
                      if (menuTimer.current) clearTimeout(menuTimer.current);
                      menuTimer.current = setTimeout(() => setMenuOpen(false), QR_FADE_MS);
                    }}
                    style={{ fontFamily: FONT_FAMILY_CSS.mono }}
                    className={`mt-4 w-full rounded-lg border px-3 pb-[7px] pt-[5px] text-center text-[10px] uppercase tracking-wider transition ${
                      prefs.isDark
                        ? "border-white/40 hover:border-white"
                        : "border-black/40 hover:border-black"
                    }`}
                  >
                    QR Code
                  </button>
                  {menuExtra}
                </div>
              )}
            </div>
          )}

          {/* Tabs */}
          <div
            ref={tabBarRef}
            className="phone-tab-scroll flex overflow-x-auto"
            style={{
              scrollbarWidth: "thin",
              scrollbarColor: `${
                prefs.isDark ? "rgba(245,239,239,0.55)" : "rgba(33,33,33,0.55)"
              } transparent`,
              // Consumed by the ::-webkit-scrollbar-thumb rule above.
              ["--phone-sb" as string]: prefs.isDark
                ? "rgba(245,239,239,0.55)"
                : "rgba(33,33,33,0.55)",
            }}
          >
            {sets.map((s) => (
              <button
                key={s.id}
                onClick={() => selectSet(s.id)}
                className={`shrink-0 whitespace-nowrap px-4 py-3 text-sm transition-colors ${
                  s.id === activeTabId
                    ? prefs.isDark
                      ? "border-b-2 border-white text-white"
                      : "border-b-2 border-black text-black"
                    : mutedClass
                }`}
              >
                {s.title}
                {s.id === liveSetId && (
                  <span
                    aria-label="Live"
                    className="ml-2 inline-block h-1.5 w-1.5 rounded-full bg-[var(--brand-green)] align-middle"
                  />
                )}
              </button>
            ))}
            {onAddSet && (
              <button
                onClick={onAddSet}
                className={`flex shrink-0 items-center px-4 py-3 ${mutedClass}`}
                aria-label="Add a set"
                title="Add a set"
              >
                <Plus className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Languages: which of a Multilanguage song's languages this phone reads. */}
      {activeLangs.length > 1 && (
        <div
          className={`flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2 ${borderClass}`}
        >
          {activeLangs.map((code) => {
            const on = activeChosen.includes(code);
            const def = isLangCode(code) ? langDef(code) : null;
            return (
              <button
                key={code}
                onClick={() => toggleLang(code)}
                aria-pressed={on}
                title={def?.label ?? code}
                style={{ fontFamily: "'Space Mono', monospace" }}
                className={`pill h-7 border px-3 text-xs uppercase tracking-wider transition ${
                  on
                    ? prefs.isDark
                      ? "border-white bg-white text-black"
                      : "border-black bg-black text-white"
                    : prefs.isDark
                      ? "border-white text-white hover:bg-white/10"
                      : "border-black text-black hover:bg-black/10"
                }`}
              >
                {def?.short ?? code}
              </button>
            );
          })}
        </div>
      )}

      {/* Chord controls — transpose and letters/numbers. */}
      {showChords && activeChordConfig && (
        <div
          className={`flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-4 py-2 ${borderClass}`}
        >
          <div className="flex items-center gap-2">
            {(["numbers", "letters"] as const).map((d) => {
              const active = activeChordConfig.display === d;
              return (
                <button
                  key={d}
                  onClick={() => setActiveChordOverride({ display: d })}
                  style={{ fontFamily: "'Space Mono', monospace" }}
                  className={`pill h-7 border px-3 text-xs uppercase tracking-wider transition ${
                    active
                      ? prefs.isDark
                        ? "border-white bg-white text-black"
                        : "border-black bg-black text-white"
                      : prefs.isDark
                        ? "border-white text-white hover:bg-white/10"
                        : "border-black text-black hover:bg-black/10"
                  }`}
                >
                  {d}
                </button>
              );
            })}
          </div>

          {/* Numbers read the same in any key and with any capo: the Key and
              Capo pills stay, dimmed, so a musician still sees the key the
              band is in. Placeholder look. */}
          <div
            className={`flex items-center gap-2 ${chordPillsOff ? "opacity-40" : ""}`}
            title={chordPillsOff ? "Numbers read the same in any key" : undefined}
          >
            <span
              className={`text-[10px] uppercase tracking-wider ${mutedClass}`}
              style={{ fontFamily: "'Space Mono', monospace" }}
            >
              Key
            </span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild disabled={chordPillsOff}>
                <button
                  style={{ fontFamily: "'Space Mono', monospace" }}
                  className={`pill flex h-7 items-center gap-1.5 border pl-3 pr-2.5 text-xs tracking-wider transition disabled:cursor-not-allowed ${
                    prefs.isDark
                      ? "border-white text-white enabled:hover:bg-white/10"
                      : "border-black text-black enabled:hover:bg-black/10"
                  }`}
                >
                  {keyName(activeChordConfig.key, activeChordConfig.minor)}
                  <ChevronDown className="h-3 w-3 shrink-0" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className={`min-w-0 ${
                  prefs.isDark
                    ? "border-white/20 bg-black text-white"
                    : "border-black/20 bg-white text-black"
                }`}
              >
                {/* The song's own key is marked, to find the way back to it. */}
                {keyChoices(activeChordConfig.minor).map(({ key: k, name }) => (
                  <DropdownMenuItem
                    key={k}
                    onClick={() => setActiveChordOverride({ key: k })}
                    style={{ fontFamily: "'Space Mono', monospace" }}
                    className={`text-xs tracking-wider ${
                      prefs.isDark
                        ? "focus:bg-white/10 focus:text-white"
                        : "focus:bg-black/10 focus:text-black"
                    }`}
                  >
                    {sameKey(k, activeChordConfig.writtenKey) ? `${name} · song` : name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {/* A guitarist's capo: the chords show as the shapes played at
                  that fret, while the key above stays what the band hears.
                  Placeholder copy and layout. */}
            {!persistChords && (
              <>
                <span
                  className={`text-[10px] uppercase tracking-wider ${mutedClass}`}
                  style={{ fontFamily: "'Space Mono', monospace" }}
                >
                  Capo
                </span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild disabled={chordPillsOff}>
                    <button
                      aria-label="Capo"
                      style={{ fontFamily: "'Space Mono', monospace" }}
                      className={`pill flex h-7 items-center gap-1.5 border pl-3 pr-2.5 text-xs tracking-wider transition disabled:cursor-not-allowed ${
                        prefs.isDark
                          ? "border-white text-white enabled:hover:bg-white/10"
                          : "border-black text-black enabled:hover:bg-black/10"
                      }`}
                    >
                      {activeChordConfig.capoChoice || "None"}
                      <ChevronDown className="h-3 w-3 shrink-0" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className={`max-h-[60vh] min-w-0 overflow-y-auto ${
                      prefs.isDark
                        ? "border-white/20 bg-black text-white"
                        : "border-black/20 bg-white text-black"
                    }`}
                  >
                    {CAPO_FRETS.map((fret) => (
                      <DropdownMenuItem
                        key={fret}
                        onClick={() => setActiveChordOverride({ capo: fret })}
                        style={{ fontFamily: "'Space Mono', monospace" }}
                        className={`text-xs tracking-wider ${
                          prefs.isDark
                            ? "focus:bg-white/10 focus:text-white"
                            : "focus:bg-black/10 focus:text-black"
                        }`}
                      >
                        {fret === 0
                          ? "None"
                          : `${fret} · ${keyName(
                              capoShapeKey(activeChordConfig.key, fret),
                              activeChordConfig.minor,
                            )} shapes`}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </div>
          {canReset && (
            <button
              type="button"
              onClick={() => setAskReset(true)}
              style={{ fontFamily: "'Space Mono', monospace" }}
              className={`pill h-7 border px-3 text-xs uppercase tracking-wider transition ${
                prefs.isDark
                  ? "border-white text-white hover:bg-white/10"
                  : "border-black text-black hover:bg-black/10"
              }`}
            >
              Reset
            </button>
          )}
        </div>
      )}
      <AlertDialog open={askReset} onOpenChange={setAskReset}>
        <AlertDialogContent className="gap-0 rounded-3xl p-8">
          <AlertDialogTitle className="text-2xl font-normal leading-tight">
            {leadsBand ? "Back to the song's own key?" : "Back to the leader's key?"}
          </AlertDialogTitle>
          <AlertDialogDescription className="mt-4 text-base text-foreground">
            {leadsBand
              ? `This song goes back to its own ${resetChords}, for everyone following.`
              : `This song goes back to the leader's ${resetChords}.`}
          </AlertDialogDescription>
          <div className="mt-8 flex gap-3">
            <button
              type="button"
              onClick={() => {
                setAskReset(false);
                resetToLeader();
              }}
              className="mono uppercase flex-1 rounded-full bg-foreground py-2 text-sm text-background"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={() => setAskReset(false)}
              className="mono uppercase flex-1 rounded-full border border-foreground py-2 text-sm"
            >
              Cancel
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      {/* Set content */}
      {/* The swipe between sets works on the whole area, not only where the
          set's words reach. */}
      <div
        className="group relative flex min-h-0 flex-1 flex-col"
        onTouchStart={(e) => {
          if (e.touches.length > 1) {
            swipe.current = null;
            return;
          }
          const p = e.touches[0];
          swipe.current = startSwipe(p.clientX, p.clientY);
        }}
        onTouchMove={(e) => {
          if (!swipe.current) return;
          if (e.touches.length > 1) {
            swipe.current = null;
            return;
          }
          const p = e.touches[0];
          swipe.current = moveSwipe(swipe.current, p.clientX, p.clientY);
        }}
        onTouchEnd={(e) => {
          if (!swipe.current) return;
          const p = e.changedTouches[0];
          const step = swipeStep(swipe.current, p.clientX, p.clientY);
          swipe.current = null;
          if (step === 1 && activeIdx < sets.length - 1) {
            selectSet(sets[activeIdx + 1].id);
          } else if (step === -1 && activeIdx > 0) {
            selectSet(sets[activeIdx - 1].id);
          }
        }}
      >
        {onEditSet && activeSet && (
          <button
            onClick={() => onEditSet(activeSet.id)}
            className={`pill absolute right-3 top-3 z-20 flex h-9 w-9 items-center justify-center border opacity-0 shadow-lg transition group-hover:opacity-100 ${
              prefs.isDark
                ? "border-white/30 bg-black text-white hover:bg-white hover:text-black"
                : "border-black/20 bg-white text-black hover:bg-black hover:text-white"
            }`}
            title="Edit this set"
            aria-label="Edit this set"
          >
            <Pencil className="h-4 w-4" />
          </button>
        )}
        <div
          ref={contentRef}
          onWheel={scrolledByHand}
          onTouchStart={(e) => (touchY.current = e.touches[0]?.clientY ?? null)}
          onTouchMove={(e) => {
            const y = e.touches[0]?.clientY;
            if (touchY.current === null || y === undefined) return;
            if (Math.abs(y - touchY.current) > 10) scrolledByHand();
          }}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          <div ref={bodyRef}>
            {activeSet && (
              <SetContent
                set={phoneSetForLangs(activeSet, langChoice[activeSet.id])}
                hiddenKeys={hiddenBySet[activeSet.id] ?? []}
                arrangement={arrangementsBySet[activeSet.id]}
                isDark={prefs.isDark}
                showChords={showChords}
                // Drawn in the capo's shapes (the key itself with no capo).
                chordConfig={
                  activeChordConfig && { ...activeChordConfig, key: activeChordConfig.shapeKey }
                }
                serifFont={prefs.fontFamily === "serif" ? "Georgia, serif" : undefined}
                live={following ? (liveHere ? live : null) : undefined}
                video={video}
                onPick={
                  following && onPick
                    ? (slideId, occ) => onPick(activeSet.id, slideId, occ)
                    : undefined
                }
              />
            )}
            {nextSet && (
              <NextUp
                title={nextSet.title}
                songKey={nextChords ? keyName(nextChords.key, nextChords.minor) : undefined}
                capo={nextChords?.capo}
                mutedClass={mutedClass}
              />
            )}
          </div>
          {/* Room below the last line, so even the end of a set can scroll up
              to where the live slide sits. */}
          {following && <div className="h-[70vh]" />}
        </div>
        {/* Placeholder (design pass): how a musician who isn't following
            sees it, and follows again. */}
        {following && liveSetId && (holdsPlace ? !tracking : liveSetId !== shownSetId) && (
          <button
            type="button"
            onClick={() => {
              setTracking(true);
              selectSet(liveSetId);
            }}
            style={{ fontFamily: FONT_FAMILY_CSS.mono }}
            className={`pill absolute bottom-[calc(env(safe-area-inset-bottom,0px)+1rem)] left-1/2 z-20 h-11 -translate-x-1/2 px-5 text-xs uppercase tracking-wider shadow-lg ${
              prefs.isDark ? "bg-white text-black" : "bg-black text-white"
            }`}
          >
            Back to live
          </button>
        )}
      </div>

      {/* QR overlay: fills the screen in the phone theme; tap anywhere to close. */}
      {qrOpen && (
        <div
          role="dialog"
          aria-label="QR Code"
          onClick={closeQr}
          className={`fixed inset-0 z-[100] flex items-center justify-center transition-opacity ease-out ${
            qrShown ? "opacity-100" : "opacity-0"
          }`}
          style={{
            backgroundColor: phoneQrColors(prefs.isDark).bg,
            transitionDuration: `${QR_FADE_MS}ms`,
          }}
        >
          {/* The X is a cue only: the tap closes via the overlay like anywhere else. */}
          <button
            aria-label="Close"
            className="absolute right-4 p-2"
            style={{
              top: "calc(env(safe-area-inset-top, 0px) + 1rem)",
              color: phoneQrColors(prefs.isDark).fg,
            }}
          >
            <X className="h-6 w-6" />
          </button>
          <QRCodeSVG
            value={qrUrl ?? phoneQrUrl(window.location.href)}
            fgColor={phoneQrColors(prefs.isDark).fg}
            bgColor={phoneQrColors(prefs.isDark).bg}
            style={{ width: "min(80vw, 80vh, 400px)", height: "min(80vw, 80vh, 400px)" }}
          />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

/** The display controls (font size / type / theme / chords) shown both in the
 *  phone's hamburger menu and — for the presenter — as a panel beside the phone
 *  preview. Styled to the phone theme it's editing (prefs.isDark). */
export function ViewerSettings({
  prefs,
  setPrefs,
  hasChords,
  dark,
}: {
  prefs: ViewerPrefs;
  setPrefs: (updater: (p: ViewerPrefs) => ViewerPrefs) => void;
  hasChords: boolean;
  /** Chrome theme (borders / muted text / active fills). The hamburger passes
   *  the phone theme; the presenter panel passes the editor theme. Kept separate
   *  from prefs.isDark, which is the phone theme the Theme swatches edit. */
  dark: boolean;
}) {
  return (
    <div
      className="space-y-4 text-sm"
      style={{ fontFamily: "'Space Mono', monospace", fontSize: "1rem" }}
    >
      {/* Font size */}
      <div>
        <div className="mb-2 flex items-center justify-between text-[10px] uppercase tracking-wider">
          <span>Font size</span>
          <span className={dark ? "text-white/40" : "text-black/40"}>
            {prefs.fontSize.toFixed(2)}×
          </span>
        </div>
        <TapRange
          min={0.85}
          max={1.8}
          step={0.05}
          value={prefs.fontSize}
          onValue={(v) => setPrefs((p) => ({ ...p, fontSize: v }))}
          className="phone-range w-full"
          // Colour the slider to the surrounding CHROME (the hamburger passes the
          // phone theme; the presenter panel passes the editor/system theme), NOT
          // the phone-preview Dark/Light toggle it's editing.
          style={{ ["--phone-fg" as string]: dark ? "#f5efef" : "#212121" }}
        />
      </div>

      {/* Font type */}
      <div>
        <div className="mb-2 text-[10px] uppercase tracking-wider">Font type</div>
        {/* Three circles in a row, 8px apart. */}
        <div className="flex gap-2">
          {(["sans", "serif", "mono"] as FontFamily[]).map((f) => {
            const active = prefs.fontFamily === f;
            return (
              <button
                key={f}
                type="button"
                onClick={() => setPrefs((p) => ({ ...p, fontFamily: f }))}
                style={{ fontFamily: FONT_FAMILY_CSS[f] }}
                aria-label={FONT_SHORT[f].label}
                title={FONT_SHORT[f].label}
                className={`flex h-12 w-12 items-center justify-center rounded-full border text-base transition ${
                  active
                    ? dark
                      ? "border-white bg-white text-black"
                      : "border-black bg-black text-white"
                    : dark
                      ? "border-white/40 hover:border-white"
                      : "border-black/40 hover:border-black"
                }`}
              >
                {FONT_SHORT[f].short}
              </button>
            );
          })}
        </div>
      </div>

      {/* Theme (of the phone view): the Settings Light / Dark Mode toggle. */}
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-wider">Theme</span>
        <ThemeToggle
          dark={prefs.isDark}
          onToggle={() => setPrefs((p) => ({ ...p, isDark: !p.isDark }))}
        />
      </div>

      {/* Chords — a toggle, only when a set actually has any. */}
      {hasChords && (
        <div className="flex items-center justify-between">
          <span className="text-[10px] uppercase tracking-wider">Chords</span>
          {/* The Theme toggle's shape and size (outlined track, solid knob),
              without an icon; dimmer when off. */}
          <button
            type="button"
            role="switch"
            aria-checked={prefs.showChords}
            aria-label="Show chords"
            onClick={() => setPrefs((p) => ({ ...p, showChords: !p.showChords }))}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-current/40 bg-transparent transition-opacity duration-200 hover:opacity-80 ${
              prefs.showChords ? "" : "opacity-50"
            }`}
          >
            <span
              className="absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-current transition-[left] duration-200"
              style={{ left: prefs.showChords ? "calc(100% - 1.25rem - 2px)" : "2px" }}
            />
          </button>
        </div>
      )}
    </div>
  );
}

/** A viewer's current chord view for the active song — always derived from
 *  the set, never written back to it. `null` when the song has no chords. */
type ChordViewConfig = { writtenKey: string; key: string; display: "letters" | "numbers" };

/** The chord view the viewer works with: the minor flag, this viewer's capo
 *  and the key its chords are drawn in. */
type ActiveChordConfig = ChordViewConfig & {
  minor: boolean;
  capo: number;
  shapeKey: string;
  /** The capo chosen (own, else the leader's), shown even while numbers
   *  ignore it. */
  capoChoice: number;
};

const NO_LEAD: LeadBySet = {};

/** A viewer's own chord choices for one song (see chordOverrides). */
type ChordOverride = { key?: string; display?: "letters" | "numbers"; capo?: number };

/** The capo frets offered: none, then 1 to 11. */
const CAPO_FRETS = Array.from({ length: 12 }, (_, i) => i);

function SetContent({
  set,
  hiddenKeys,
  arrangement,
  isDark,
  showChords,
  chordConfig,
  serifFont,
  live,
  video,
  onPick,
}: {
  video?: LiveVideo;
  /** Following: a tap on a slide puts it live. */
  onPick?: (slideId: string, occ: number) => void;
  /** Following: the live slide, or null when it isn't in this set. Every
   *  slide then keeps a block of its own, the live one highlighted. */
  live?: ViewerLive | null;
  set: PhoneSet;
  hiddenKeys: string[];
  arrangement?: string[];
  isDark: boolean;
  showChords: boolean;
  chordConfig: ChordViewConfig | null;
  /** The viewer's serif stack when Serif is picked: Japanese song lines then
   *  keep the Japanese serif instead of the page's Chinese one. */
  serifFont?: string;
}) {
  // Drop the sections the leader hid before anything is grouped or rendered —
  // the phone mirrors the presenter's visibility exactly.
  const hidden = hiddenSlideIndices(set.slides ?? [], hiddenKeys);
  const slides = (set.slides ?? []).filter((_, i) => !hidden.has(i));
  // An arranged song plays its sections in the leader's order, repeats
  // included, with sections added to the song since then put in (the same
  // resolution as the presenter). Keys left over from an edit are skipped; if
  // none survive, the hiding above applies, the same fallback as the presenter.
  const arranged =
    set.type === "song" &&
    arrangement?.length &&
    arrangedEntries(set.slides ?? [], arrangement).length
      ? arrangedEntries(set.slides ?? [], effectiveArrangement(set.slides ?? [], arrangement))
      : [];
  // Following: where the live slide sits among the slides as played.
  const played =
    arranged.length > 0 ? arranged.flatMap((e) => e.group.items.map((it) => it.slide)) : slides;
  const liveAt = live === undefined ? undefined : livePosition(played, live);
  // The slide played k-th, and which time through the song that is.
  const pickAt =
    onPick &&
    ((k: number) => {
      const slide = played[k];
      if (!slide?.id) return;
      onPick(slide.id, played.slice(0, k).filter((p) => p.id === slide.id).length);
    });
  const pickSlide = (slide: PhoneSlide) => pickAt && (() => pickAt(slides.indexOf(slide)));

  if (set.type === "scripture") {
    // Group slides by section, preserving order
    const groups: { section: string | undefined; lines: string[]; run: PhoneSlide[] }[] = [];
    for (const slide of slides) {
      const last = groups[groups.length - 1];
      const key = slide.importIndex !== undefined ? `i${slide.importIndex}` : slide.section;
      const lastKey =
        last &&
        (last.run[0]?.importIndex !== undefined ? `i${last.run[0].importIndex}` : last.section);
      if (last && lastKey === key) {
        last.lines.push(...(slide.lines ?? []));
        last.run.push(slide);
      } else {
        groups.push({ section: slide.section, lines: [...(slide.lines ?? [])], run: [slide] });
      }
    }

    const refClass = `text-xs uppercase tracking-widest ${isDark ? "opacity-40" : "opacity-50"}`;
    if (liveAt !== undefined) {
      return (
        <div className="space-y-6 px-4 py-6">
          {groups.map((group, i) => (
            <LivePassage
              key={i}
              run={group.run}
              reference={group.section ?? group.run[0]?.reference}
              versions={set.versions}
              live={liveAt - slides.indexOf(group.run[0])}
              isDark={isDark}
              onPick={pickAt && ((j) => pickAt(slides.indexOf(group.run[0]) + j))}
            />
          ))}
        </div>
      );
    }
    if (set.versions?.length) {
      // A stacked scripture: each passage in every version the workspace shows.
      return (
        <div className="space-y-6 px-4 py-6">
          {groups.map((group, i) => (
            <div key={i} className="space-y-3">
              {passageByVersion(group.run, set.versions!).map((p) => (
                <div key={p.version} className="space-y-1">
                  {p.ref && <p className={refClass}>{p.ref}</p>}
                  <p className="leading-relaxed">{renderInline(p.text)}</p>
                </div>
              ))}
            </div>
          ))}
        </div>
      );
    }

    return (
      <div className="space-y-6 px-4 py-6">
        {groups.map((group, i) => (
          <div key={i} className="space-y-1">
            {group.section && (
              <p
                className={`text-xs uppercase tracking-widest ${isDark ? "opacity-40" : "opacity-50"}`}
              >
                {group.section}
              </p>
            )}
            <p className="leading-relaxed">{renderInline(group.lines.join(" "))}</p>
          </div>
        ))}
      </div>
    );
  }

  if (set.type === "song") {
    // Group consecutive slides that share a section into one flowing block;
    // an arranged song takes one block per arrangement entry instead.
    // Call and Response roles ride along, one per line.
    const rolesOf = (slide: PhoneSlide) =>
      (slide.lines ?? []).map((_, i) => slide.roles?.[i] ?? null);
    const langsOf = (slide: PhoneSlide) => (slide.lines ?? []).map((_, i) => slide.lineLangs?.[i]);
    const groups: {
      section: string | undefined;
      lines: string[];
      roles: (Role | null)[];
      langs: (string | undefined)[];
      /** How many lines each of its slides has. */
      counts: number[];
    }[] = [];
    if (arranged.length > 0) {
      for (const e of arranged) {
        groups.push({
          section: e.group.section ?? undefined,
          lines: e.group.items.flatMap(({ slide }) => slide.lines ?? []),
          roles: e.group.items.flatMap(({ slide }) => rolesOf(slide)),
          langs: e.group.items.flatMap(({ slide }) => langsOf(slide)),
          counts: e.group.items.map(({ slide }) => slide.lines?.length ?? 0),
        });
      }
    }
    let prevSlide: PhoneSlide | undefined;
    for (const slide of arranged.length > 0 ? [] : slides) {
      const last = groups[groups.length - 1];
      const opens = opensSection(prevSlide, slide);
      prevSlide = slide;
      if (last && !opens) {
        last.lines.push(...(slide.lines ?? []));
        last.roles.push(...rolesOf(slide));
        last.langs.push(...langsOf(slide));
        last.counts.push(slide.lines?.length ?? 0);
      } else {
        groups.push({
          section: slide.section,
          lines: [...(slide.lines ?? [])],
          roles: rolesOf(slide),
          langs: langsOf(slide),
          counts: [slide.lines?.length ?? 0],
        });
      }
    }
    // Each block's first slide, counted through the song as played.
    const starts = groups.map((_, i) =>
      groups.slice(0, i).reduce((n, g) => n + g.counts.length, 0),
    );
    // A song with no chords shouldn't get the wider chord-row spacing just
    // because the viewer has chords switched on.
    const showChordsHere = showChords && phoneSetHasChords(set);
    return (
      <div className="space-y-6 px-4 py-6">
        {groups.map((group, i) => (
          <SlideBlock
            key={i}
            section={group.section}
            lines={group.lines}
            roles={group.roles}
            langs={group.langs}
            serifFont={serifFont}
            roleStyle={{
              marks: slides.some((sl) => sl.roleMarks),
              align: slides.find((sl) => sl.roleAlign)?.roleAlign,
            }}
            isDark={isDark}
            chordConfig={chordConfig}
            showChords={showChordsHere}
            follow={
              liveAt === undefined
                ? undefined
                : {
                    counts: group.counts,
                    live: liveAt - starts[i],
                    pick: pickAt && ((j) => pickAt(starts[i] + j)),
                  }
            }
          />
        ))}
      </div>
    );
  }

  if (set.type === "message") {
    // A message mixes scripture passages, points and images in one order.
    // Consecutive verses of the same passage flow together; each point/image is
    // rendered on its own so the reader sees the same sequence as the screen.
    type Blk =
      | {
          kind: "scripture";
          key: string | number | undefined;
          ref?: string;
          lines: string[];
          run: PhoneSlide[];
        }
      | { kind: "element"; slide: PhoneSlide };
    const blocks: Blk[] = [];
    for (const slide of slides) {
      if (slide.kind === "scripture") {
        const slideLines = slide.lines ?? [];
        const key = slide.importIndex ?? slide.section;
        const last = blocks[blocks.length - 1];
        if (last && last.kind === "scripture" && last.key === key) {
          last.lines.push(...slideLines);
          last.run.push(slide);
        } else {
          blocks.push({
            kind: "scripture",
            key,
            ref: slide.reference ?? slide.section,
            lines: [...slideLines],
            run: [slide],
          });
        }
      } else {
        blocks.push({ kind: "element", slide });
      }
    }

    const refClass = `text-xs uppercase tracking-widest ${isDark ? "opacity-40" : "opacity-50"}`;
    return (
      <div className="space-y-6 px-4 py-6">
        {blocks.map((b, i) => {
          if (b.kind === "scripture" && liveAt !== undefined) {
            return (
              <LivePassage
                key={i}
                run={b.run}
                reference={b.ref}
                versions={set.versions}
                live={liveAt - slides.indexOf(b.run[0])}
                isDark={isDark}
                onPick={pickAt && ((j) => pickAt(slides.indexOf(b.run[0]) + j))}
              />
            );
          }
          if (b.kind === "scripture") {
            const stacked = set.versions?.length ? passageByVersion(b.run, set.versions) : [];
            if (stacked.length) {
              return (
                <div key={i} className="space-y-3">
                  {stacked.map((p) => (
                    <div key={p.version} className="space-y-1">
                      {p.ref && <p className={refClass}>{p.ref}</p>}
                      <p className="leading-relaxed">{renderInline(p.text)}</p>
                    </div>
                  ))}
                </div>
              );
            }
            return (
              <div key={i} className="space-y-1">
                {b.ref && <p className={refClass}>{b.ref}</p>}
                <p className="leading-relaxed">{renderInline(b.lines.join(" "))}</p>
              </div>
            );
          }
          const slide = b.slide;
          if (liveAt !== undefined) {
            return (
              <FollowSlide
                key={i}
                live={slides.indexOf(slide) === liveAt}
                isDark={isDark}
                onPick={pickSlide(slide)}
              >
                <MessageElement slide={slide} isDark={isDark} />
              </FollowSlide>
            );
          }
          return <MessageElement key={i} slide={slide} isDark={isDark} />;
        })}
      </div>
    );
  }

  if (set.type === "media") {
    // Sections (from the editor's dividers) show their names above their
    // media, as a song's sections do.
    const groups = groupSlides(slides);
    const sectioned = groups.length > 1 || groups[0]?.section;
    return (
      <div className="space-y-6 px-4 py-6">
        {groups.map((g) => {
          const media = g.items
            .map((i) => i.slide)
            .filter((s) => s.imageUrl || s.youtubeId || s.videoUrl);
          if (media.length === 0) return null;
          return (
            <div key={g.key} className="space-y-4">
              {sectioned && g.section && (
                <p
                  className={`text-xs uppercase tracking-widest ${isDark ? "opacity-40" : "opacity-50"}`}
                >
                  {g.section}
                </p>
              )}
              {media.map((slide, i) =>
                liveAt === undefined ? (
                  <MediaSlide key={slide.id ?? i} slide={slide} />
                ) : (
                  <FollowSlide
                    key={slide.id ?? i}
                    live={slides.indexOf(slide) === liveAt}
                    isDark={isDark}
                    onPick={pickSlide(slide)}
                  >
                    {slides.indexOf(slide) === liveAt &&
                    video &&
                    (slide.youtubeId || slide.videoUrl) ? (
                      <div className="relative aspect-video w-full bg-black">
                        <VideoLayer
                          slide={slide}
                          variant="stage"
                          videoCmd={video.cmd}
                          muted={!!video.clock}
                          syncTo={video.clock}
                          onTime={video.onTime}
                          onEnded={video.onEnded}
                        />
                      </div>
                    ) : (
                      <MediaSlide slide={slide} still />
                    )}
                  </FollowSlide>
                ),
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return null;
}

/** One point or image of a message. */
function MessageElement({ slide, isDark }: { slide: PhoneSlide; isDark: boolean }) {
  if (slide.kind === "image") {
    return slide.imageUrl ? (
      <img src={slide.imageUrl} alt="" loading="lazy" className="w-full rounded-lg" />
    ) : null;
  }
  const lines = (slide.lines ?? []).filter((l) => l.trim());
  // Points share the reading text size (they inherit it, so they scale
  // with the viewer's font slider and read consistently beside verses);
  // bullets are a touch smaller.
  if (slide.pointType === "quote") {
    return (
      <div className="space-y-1">
        <p className="font-semibold leading-relaxed">“{renderInline(lines.join(" "))}”</p>
        {slide.attribution?.trim() && (
          <p className={`text-[0.8em] ${isDark ? "opacity-60" : "opacity-70"}`}>
            — {renderInline(slide.attribution.trim())}
          </p>
        )}
      </div>
    );
  }
  if (slide.pointType === "bullets") {
    return (
      <div className="space-y-1 text-[0.85em]">
        {slide.title?.trim() && <p className="font-semibold">{renderInline(slide.title)}</p>}
        <ul
          className={`space-y-1 pl-5 ${slide.listStyle === "numbers" ? "list-decimal" : "list-disc"}`}
        >
          {lines.map((l, j) => (
            <li key={j} className="leading-relaxed">
              {renderInline(l)}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return <p className="font-semibold leading-relaxed">{renderInline(lines.join(" "))}</p>;
}

/** Following: the live video's commands and where the one with the sound is. */
/** The live video: its play / pause, and either where the one with the
 *  sound is (played along muted, in step) or, on the phone that has the
 *  sound (the leader with no screen), where this one is and when it ends. */
export interface LiveVideo {
  cmd: LiveState["videoCmd"];
  clock?: StoreApi<VideoClock | null>;
  onTime?: (current: number, duration: number) => void;
  onEnded?: () => void;
}

/** Following: one slide of a set, the live one highlighted (and found by the
 *  viewer to keep it in view). */
function FollowSlide({
  live,
  isDark,
  marks = false,
  className = "",
  onPick,
  children,
}: {
  live: boolean;
  isDark: boolean;
  /** The leader's tap puts this slide live. Not focusable: a pedal's Space
   *  is for the slides, never for whatever was tapped last. */
  onPick?: () => void;
  /** Call and Response's L / P marks hang left of the words: leave them room. */
  marks?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      aria-current={live ? "true" : undefined}
      role={onPick ? "button" : undefined}
      onClick={onPick}
      className={`-mx-2 rounded-lg border-l-4 ${onPick ? "cursor-pointer" : ""} py-1.5 pr-2 transition-opacity duration-200 ${marks ? "pl-5" : "pl-2"} ${
        live
          ? `border-[var(--brand-green)] ${isDark ? "bg-white/[0.08]" : "bg-black/[0.06]"}`
          : "border-transparent opacity-70"
      } ${className}`}
    >
      {children}
    </div>
  );
}

/** Following: a passage verse by verse, each slide in every version the
 *  screen shows, under a reference that stays in view while it's read. */
function LivePassage({
  run,
  reference,
  versions,
  live,
  isDark,
  onPick,
}: {
  onPick?: (i: number) => void;
  run: PhoneSlide[];
  reference?: string;
  versions?: string[];
  /** The live slide's place in the run (anything outside it = not here). */
  live: number;
  isDark: boolean;
}) {
  const stacked = passageByVersion(run, versions ?? []);
  const refs = stacked.length ? stacked.map((p) => p.ref) : [reference];
  const label = [...new Set(refs.filter(Boolean))].join(" · ");
  return (
    <div className="space-y-1">
      {label && (
        <p
          className={`sticky top-0 z-10 py-1 text-xs uppercase tracking-widest ${
            isDark ? "bg-black text-white/50" : "bg-white text-black/50"
          }`}
        >
          {label}
        </p>
      )}
      {run.map((slide, i) => {
        const texts = stacked
          .map((p) => ({ key: p.version, text: slide.linesByVersion?.[p.version]?.trim() ?? "" }))
          .filter((t) => t.text);
        if (!texts.length) texts.push({ key: "", text: (slide.lines ?? []).join(" ") });
        return (
          <FollowSlide
            key={slide.id ?? i}
            live={i === live}
            isDark={isDark}
            onPick={onPick && (() => onPick(i))}
            className="space-y-2"
          >
            {texts.map((t) => (
              <p key={t.key} className="leading-relaxed">
                {renderInline(t.text)}
              </p>
            ))}
          </FollowSlide>
        );
      })}
    </div>
  );
}

/** Following: what comes after this set, in view as it ends, so the band can
 *  get ready. */
/** What comes next, with the key and capo as this musician plays it. */
function NextUp({
  title,
  songKey,
  capo,
  mutedClass,
}: {
  title: string;
  songKey?: string;
  capo?: number;
  mutedClass: string;
}) {
  return (
    <div className="px-4 pb-6">
      <p
        className={`text-[10px] uppercase tracking-wider ${mutedClass}`}
        style={{ fontFamily: FONT_FAMILY_CSS.mono }}
      >
        Next{songKey && ` · Key ${songKey}`}
        {songKey && !!capo && ` · Capo ${capo}`}
      </p>
      <p className="font-semibold">{title}</p>
    </div>
  );
}

function MediaSlide({ slide, still = false }: { slide: PhoneSlide; still?: boolean }) {
  // Following: a video's first frame, with nothing to press: the leader plays
  // it, and the sound belongs to the room.
  if (still && slide.youtubeId) {
    return <img src={youtubePosterUrl(slide.youtubeId)} alt="" loading="lazy" className="w-full" />;
  }
  if (still && slide.videoUrl) {
    return (
      <video
        className="pointer-events-none w-full bg-black"
        // A start time makes iPhones paint the first frame.
        src={`${slide.videoUrl}#t=0.001`}
        muted
        playsInline
        preload="metadata"
      />
    );
  }

  // YouTube → privacy-friendly nocookie embed.
  if (slide.youtubeId) {
    return (
      <div className="aspect-video w-full">
        <iframe
          className="h-full w-full border-0"
          src={`https://www.youtube-nocookie.com/embed/${slide.youtubeId}?rel=0&modestbranding=1&playsinline=1`}
          title={slide.title ?? "Video"}
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
        />
      </div>
    );
  }

  // Uploaded file / direct URL → native <video>.
  if (slide.videoUrl) {
    return (
      <video
        className="w-full bg-black"
        src={slide.videoUrl}
        controls
        playsInline
        preload="metadata"
      />
    );
  }

  if (slide.imageUrl) {
    // The browser loads it as it comes near the screen, so a long gathering
    // doesn't download every picture at once.
    return <img src={slide.imageUrl} alt="" loading="lazy" className="w-full" />;
  }

  return null;
}

/** Call and Response on the phone: a gap where the reader changes, and the
 *  song's alignment (Left: People indented; split: People on the right). */
function roleLineClass(
  roles: (Role | null)[] | undefined,
  j: number,
  align?: "left" | "split",
): string {
  if (!roles?.some(Boolean)) return "";
  const role = roles[j] ?? null;
  // A gap wherever the reader changes, a line with no reader included.
  const gap = j > 0 && (roles[j - 1] ?? null) !== role ? "mt-3" : "";
  let side = "";
  if (align === "left" && role === "people") side = "pl-6";
  if (align === "split") side = role === "people" ? "text-right" : "text-left";
  return `${gap} ${side}`.trim();
}

/** A song line's own serif when it is Japanese (kana or tagged), Traditional
 *  Chinese or another CJK tag; plain lines keep the page's stack. */
function lineSerifStyle(
  serifFont: string | undefined,
  line: string,
  lang: string | undefined,
): CSSProperties | undefined {
  const stack = serifFont && cjkSerifStack(serifFont, stripChords(line), lang);
  return stack ? { fontFamily: stack } : undefined;
}

function SlideBlock({
  section,
  lines,
  roles,
  langs,
  serifFont,
  roleStyle,
  isDark,
  chordConfig,
  showChords,
  follow,
}: {
  /** Following: how many lines each of its slides has, and which one is live
   *  (anything outside them = not in this block). */
  follow?: { counts: number[]; live: number; pick?: (i: number) => void };
  section: string | undefined;
  lines: string[];
  roles?: (Role | null)[];
  langs?: (string | undefined)[];
  serifFont?: string;
  roleStyle?: { marks: boolean; align?: "left" | "split" };
  isDark: boolean;
  chordConfig: ChordViewConfig | null;
  showChords: boolean;
}) {
  const mutedClass = isDark ? "opacity-40" : "opacity-50";
  const chords: SongChords | undefined = chordConfig
    ? { key: chordConfig.key, display: chordConfig.display }
    : undefined;
  const gap = showChords ? "space-y-2" : "space-y-1";
  const rows = lines.map((line, j) => (
    <ChordLine
      key={j}
      line={
        chordConfig && chordConfig.writtenKey !== chordConfig.key
          ? transposeLyrics(line, chordConfig.writtenKey, chordConfig.key)
          : line
      }
      chords={chords}
      show={showChords}
      role={roles?.[j]}
      lang={langs?.[j]}
      style={lineSerifStyle(serifFont, line, langs?.[j])}
      roleMark={!!roleStyle?.marks && !!roles && startsRoleRun(roles, j)}
      className={`leading-relaxed ${roleLineClass(roles, j, roleStyle?.align)}`}
      chordClassName="text-[0.7em] font-semibold"
      chordStyle={{ fontFamily: "'Space Mono', monospace" }}
    />
  ));
  return (
    <div className={gap}>
      {section?.trim() && (
        <p className={`text-xs uppercase tracking-widest ${mutedClass}`}>{section}</p>
      )}
      {follow
        ? follow.counts.map((n, i) => {
            const from = follow.counts.slice(0, i).reduce((a, b) => a + b, 0);
            return (
              <FollowSlide
                key={i}
                live={i === follow.live}
                isDark={isDark}
                onPick={follow.pick && (() => follow.pick?.(i))}
                marks={roleStyle?.marks}
                className={gap}
              >
                {rows.slice(from, from + n)}
              </FollowSlide>
            );
          })
        : rows}
    </div>
  );
}
