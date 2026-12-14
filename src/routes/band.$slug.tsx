import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { ChordChart } from "@/components/ChordChart";
import { APP_NAME } from "@/lib/appConfig";
import { chartChords } from "@/lib/chord-chart";
import { KEYS, type ChordDisplay } from "@/lib/chords";
import { useRoomFeed } from "@/hooks/use-room-feed";
import { useWakeLock } from "@/hooks/use-wake-lock";

// The band link: the live song as a chord chart for the musicians, following
// the slides as the leader moves them (from the phone remote, by hand or a
// foot pedal) or the desktop presenter. No sign in, like the screen link it
// sits beside; it reads the same room, joined as a "band" socket so it never
// counts as a screen, and only while the leader has the band on. Each
// musician picks their own key, chord letters or numbers and text size, on
// their screen only.

export const Route = createFileRoute("/band/$slug")({
  head: () => ({
    meta: [
      { title: `Band | ${APP_NAME}` },
      { name: "robots", content: "noindex" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
    ],
  }),
  component: Band,
});

const SIZE_KEY = "phyto.band.textScale";
const SIZES = [0.85, 1, 1.15, 1.3, 1.5, 1.75, 2];

function loadSize(): number {
  if (typeof localStorage === "undefined") return 1;
  const n = Number(localStorage.getItem(SIZE_KEY));
  return SIZES.includes(n) ? n : 1;
}

function Band() {
  const { slug } = Route.useParams();
  const { meta, sets, live, connected, off } = useRoomFeed(slug, "band");
  useWakeLock();

  const [size, setSize] = useState(1);
  useEffect(() => setSize(loadSize()), []);
  const resize = (dir: 1 | -1) => {
    const i = Math.max(0, Math.min(SIZES.length - 1, SIZES.indexOf(size) + dir));
    setSize(SIZES[i]);
    localStorage.setItem(SIZE_KEY, String(SIZES[i]));
  };
  // This musician's own key and letters / numbers, per song, for this visit.
  const [overrides, setOverrides] = useState<
    Record<string, { key?: string; display?: ChordDisplay }>
  >({});

  const liveSet = live?.setId ? sets[live.setId] : undefined;
  const song = liveSet?.kind === "song" ? liveSet : undefined;
  const override = song ? overrides[song.id] : undefined;
  const chords = song ? chartChords(song, override) : null;
  const patch = (p: { key?: string; display?: ChordDisplay }) => {
    if (!song) return;
    setOverrides((o) => ({ ...o, [song.id]: { ...o[song.id], ...p } }));
  };

  const BTN =
    "flex h-9 w-9 items-center justify-center rounded-full border border-foreground/40 active:bg-foreground/15 disabled:opacity-30";
  const waiting = off
    ? "The band is off. This page follows along once the leader turns it on."
    : !meta
      ? "Waiting for the leader to start presenting from their phone."
      : !liveSet
        ? "Nothing is live yet."
        : !song
          ? liveSet.name
          : null;

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex shrink-0 items-center gap-3 border-b border-foreground/15 px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold">{song?.name ?? APP_NAME}</p>
          <p className="mono text-[10px] uppercase tracking-wider text-muted-foreground">
            {connected || off ? "Band" : "Reconnecting"}
            {chords && chords.key !== chords.writtenKey && ` · Written in ${chords.writtenKey}`}
          </p>
        </div>
        {chords && (
          <>
            <label className="sr-only" htmlFor="band-key">
              Key
            </label>
            <select
              id="band-key"
              value={chords.key}
              onChange={(e) => patch({ key: e.target.value })}
              className="mono h-9 rounded-full border border-foreground/40 bg-background px-3 text-sm"
            >
              {KEYS.map((k) => (
                <option key={k} value={k}>
                  {k}
                  {k === chords.writtenKey ? " ·" : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                patch({ display: chords.display === "numbers" ? "letters" : "numbers" })
              }
              className="mono h-9 rounded-full border border-foreground/40 px-3 text-xs uppercase tracking-wider active:bg-foreground/15"
              aria-label={
                chords.display === "numbers" ? "Show chord letters" : "Show Nashville numbers"
              }
            >
              {chords.display === "numbers" ? "1 4 5" : "A B C"}
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => resize(-1)}
          disabled={size === SIZES[0]}
          className={BTN}
          aria-label="Smaller text"
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => resize(1)}
          disabled={size === SIZES[SIZES.length - 1]}
          className={BTN}
          aria-label="Larger text"
        >
          <Plus className="h-4 w-4" />
        </button>
      </header>
      {song ? (
        <ChordChart
          set={song}
          arrangement={meta?.arranged?.[song.id]}
          hidden={meta?.hidden?.[song.id]}
          liveSlideId={live?.slideId}
          liveOcc={live?.slideOcc}
          chordKey={override?.key}
          chordDisplay={override?.display}
          textScale={size}
          className="flex-1"
        />
      ) : (
        <p className="mono flex flex-1 items-center justify-center px-8 text-center text-xs uppercase leading-relaxed tracking-wider text-muted-foreground">
          {waiting}
        </p>
      )}
    </div>
  );
}
