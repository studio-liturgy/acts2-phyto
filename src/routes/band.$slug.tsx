import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { PhoneViewer } from "@/components/PhoneViewer";
import { APP_NAME } from "@/lib/appConfig";
import { toPhoneSet } from "@/lib/gathering-phone-sets";
import { preloadImage, youtubePosterUrl } from "@/lib/media-preload";
import { gatheringRun, runIndex } from "@/lib/remote-run";
import { parseLeadBySet } from "@/lib/lead-chords";
import { useRoomFeed } from "@/hooks/use-room-feed";
import { useWakeLock } from "@/hooks/use-wake-lock";

// The band link: the gathering as the gathering link lays it out, for the
// musicians, following the slides as the leader moves them (from the phone
// remote, by hand or a foot pedal) or the desktop presenter. No sign in, like
// the screen link it sits beside; it reads the same room, joined as a "band"
// socket so it never counts as a screen, and only while the leader has the
// band on. Each song starts on the leader's key and capo; each musician's own
// key, capo, chord letters or numbers, languages and text size are theirs.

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

/** A shorter drop than this (a phone waking up) isn't worth a notice. */
const RECONNECTING_AFTER_MS = 2000;

function Band() {
  const { slug } = Route.useParams();
  const { meta, sets, live, connected, off, videoClock } = useRoomFeed(slug, "band");
  useWakeLock();

  const phoneSets = useMemo(
    () =>
      // A set can sit in a gathering twice; it gets one tab.
      [...new Set(meta?.setIds)].flatMap((id) => (sets[id] ? [toPhoneSet(sets[id])] : [])),
    [meta?.setIds, sets],
  );

  // The page shows the live set; when the next slide opens the next set (a
  // song's last slide), its picture is fetched ahead, so it's there in time.
  const leadBySet = useMemo(() => parseLeadBySet(meta?.lead), [meta?.lead]);
  const run = useMemo(
    () => gatheringRun(meta?.setIds ?? [], sets, meta?.arranged, meta?.hidden),
    [meta, sets],
  );
  const at = live ? runIndex(run, live) : -1;
  const next = at >= 0 ? run[at + 1] : undefined;
  const nextSlide =
    next && next.setId !== live?.setId
      ? sets[next.setId]?.slides.find((s) => s.id === next.slideId)
      : undefined;
  const nextPicture =
    nextSlide?.imageUrl ?? (nextSlide?.youtubeId ? youtubePosterUrl(nextSlide.youtubeId) : null);
  useEffect(() => {
    if (nextPicture) void preloadImage(nextPicture).catch(() => {});
  }, [nextPicture]);

  const [reconnecting, setReconnecting] = useState(false);
  useEffect(() => {
    if (connected) {
      setReconnecting(false);
      return;
    }
    const t = setTimeout(() => setReconnecting(true), RECONNECTING_AFTER_MS);
    return () => clearTimeout(t);
  }, [connected]);

  if (off || !meta || phoneSets.length === 0) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-black px-8 text-center text-white">
        <p>
          {off
            ? "The band is off. This page follows along once the leader turns it on."
            : "Waiting for the leader to start."}
        </p>
      </div>
    );
  }

  return (
    <>
      <PhoneViewer
        sets={phoneSets}
        hiddenBySet={meta.hidden}
        arrangementsBySet={meta.arranged}
        leadBySet={leadBySet}
        live={live}
        prefsScope="band"
        video={{ cmd: live?.videoCmd, clock: videoClock }}
      />
      {reconnecting && (
        <p
          role="status"
          className="mono pointer-events-none fixed bottom-[calc(env(safe-area-inset-bottom,0px)+0.5rem)] right-3 z-30 rounded-full bg-black/80 px-3 py-1 text-[10px] uppercase tracking-wider text-white"
        >
          Reconnecting
        </p>
      )}
    </>
  );
}
