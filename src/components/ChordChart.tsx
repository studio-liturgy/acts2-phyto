import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import { ChordLine } from "@/components/ChordLine";
import {
  chartChords,
  chartLine,
  chordChartBlocks,
  liveChartPos,
  type ChartChords,
} from "@/lib/chord-chart";
import type { ChordDisplay } from "@/lib/chords";
import type { Set as PhytoSet } from "@/lib/types";

/** Where the live slide sits once it has scrolled into place: this share of
 *  the way down the chart, so what was just sung stays in sight above it and
 *  the next lines are in view below. */
const LIVE_AT = 0.18;

/**
 * A song as a chord chart for the people playing it: every section in play
 * order, chords above the words, the live slide highlighted and kept in view
 * as the slides move on. Nothing to scroll or tap while playing: it follows
 * whoever is advancing the slides (a foot pedal, the remote, the presenter).
 *
 * Chords show in the song's key, or the viewer's own (`chordKey`), on this
 * screen only.
 */
export function ChordChart({
  set,
  arrangement,
  hidden,
  liveSlideId,
  liveOcc,
  chordKey,
  chordDisplay,
  textScale = 1,
  onPick,
  className = "",
}: {
  set: PhytoSet;
  /** The gathering's arrangement for this song (ordered section keys). */
  arrangement?: string[];
  /** Section keys the leader hid in this gathering. */
  hidden?: string[];
  liveSlideId?: string | null;
  liveOcc?: number;
  /** The viewer's own key, overriding the song's. */
  chordKey?: string;
  /** The viewer's own letters / numbers choice. */
  chordDisplay?: ChordDisplay;
  /** Text size, 1 = the default. */
  textScale?: number;
  /** Tapping a slide: given, it puts that slide live (the leader's remote). */
  onPick?: (slideId: string, occ: number) => void;
  className?: string;
}) {
  const blocks = useMemo(
    () => chordChartBlocks(set.slides, arrangement, hidden),
    [set.slides, arrangement, hidden],
  );
  const chords: ChartChords | null = useMemo(
    () => chartChords(set, { key: chordKey, display: chordDisplay }),
    [set, chordKey, chordDisplay],
  );
  const livePos = liveChartPos(blocks, { slideId: liveSlideId, occ: liveOcc });
  const liveKey = livePos ? `${livePos[0]}:${livePos[1]}` : null;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const liveRef = useRef<HTMLElement | null>(null);
  const setLiveEl = (el: HTMLElement | null) => {
    liveRef.current = el;
  };
  // A new song starts at its top.
  useLayoutEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [set.id]);
  // Follow the live slide: glide it to just below the top of the chart. The
  // first placement (a fresh chart) jumps there with no glide.
  const placed = useRef(false);
  useEffect(() => {
    const box = scrollRef.current;
    const el = liveRef.current;
    if (!box || !el) return;
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTo({
      top: Math.max(0, top - box.clientHeight * LIVE_AT),
      behavior: placed.current ? "smooth" : "instant",
    });
    placed.current = true;
  }, [liveKey, set.id, textScale]);

  const chordView = chords ? { key: chords.key, display: chords.display } : undefined;

  return (
    <div
      ref={scrollRef}
      className={`min-h-0 overflow-y-auto overscroll-contain ${className}`}
      style={{ fontSize: `${textScale * 1.125}rem` } as CSSProperties}
    >
      {/* Room below the last line, so even the end of the song can scroll up
          to where the live slide sits. */}
      <div className="space-y-5 px-4 pb-[70vh] pt-4">
        {blocks.map((block, b) => {
          const isLiveBlock = livePos?.[0] === b;
          return (
            <section key={block.entryKey} className="space-y-1">
              {block.label && (
                <p
                  className={`mono text-[0.65em] uppercase tracking-widest ${
                    isLiveBlock ? "opacity-90" : "opacity-50"
                  }`}
                >
                  {block.label}
                </p>
              )}
              {block.slides.map((sl, s) => {
                const isLive = isLiveBlock && livePos?.[1] === s;
                const body = (
                  <div className={chords ? "space-y-2" : "space-y-1"}>
                    {sl.lines.map((line, j) => (
                      <ChordLine
                        key={j}
                        line={chartLine(line, chords)}
                        chords={chordView}
                        show={!!chords}
                        className="leading-relaxed"
                        chordClassName="text-[0.85em] font-bold text-[var(--brand-orange)]"
                        chordStyle={{ fontFamily: "'Space Mono', monospace" }}
                      />
                    ))}
                  </div>
                );
                const look = `block w-full rounded-lg border-l-4 py-1.5 pl-3 pr-2 text-left transition-opacity duration-200 ${
                  isLive
                    ? "border-[var(--brand-green)] bg-foreground/[0.06] opacity-100"
                    : "border-transparent opacity-70"
                }`;
                return onPick ? (
                  <button
                    key={`${sl.slideId}:${sl.occ}`}
                    ref={isLive ? setLiveEl : undefined}
                    type="button"
                    onClick={() => onPick(sl.slideId, sl.occ)}
                    aria-current={isLive ? "true" : undefined}
                    className={look}
                  >
                    {body}
                  </button>
                ) : (
                  <div
                    key={`${sl.slideId}:${sl.occ}`}
                    ref={isLive ? setLiveEl : undefined}
                    aria-current={isLive ? "true" : undefined}
                    className={look}
                  >
                    {body}
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
    </div>
  );
}
