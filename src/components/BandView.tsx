import { useMemo, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { PhoneViewer } from "@/components/PhoneViewer";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { haptic } from "@/lib/haptics";
import { NO_SETS } from "@/lib/phone-layout";
import { useRemote } from "@/lib/remote-client";
import { bandLinkUrl } from "@/lib/remote-protocol";
import type { RunPos } from "@/lib/remote-run";
import { toPhoneSet } from "@/lib/gathering-phone-sets";
import { isVideoPlaying, useGatheringSections, useLibrary, useLive } from "@/lib/store";
import type { LeadBySet } from "@/lib/lead-chords";
import { useVideoClock, useVideoTime } from "@/lib/video-time";

/**
 * The band view, in the remote's own controls while the band is on: the
 * gathering as the musicians see it, following the live slide, in the space
 * under the slide row (which stays as it is). A tap on a slide puts it live;
 * its own Previous and Next stay in thumb reach, with Clear between them,
 * or Play / Pause while a video is live. Videos play along muted: the
 * screen has the sound.
 *
 * The desktop presenter shows it too (its Band view), in a phone-sized
 * frame; there the Output window has the sound.
 *
 * Its key and capo pickers are the leader's: every band phone starts each
 * song on them (lib/lead-chords.ts).
 *
 * Placeholder: the look of the controls is still to come.
 */
const NO_LEAD: LeadBySet = {};

export function BandView({
  gatheringId,
  setIds,
  run,
  liveAt,
  arranged,
  hidden,
  go,
  prev,
  next,
  slug,
  onBrowseSet,
  lead = false,
}: {
  gatheringId: string;
  setIds: string[];
  run: RunPos[];
  liveAt: number;
  arranged: Record<string, string[]>;
  hidden: Record<string, string[]>;
  go: (p: RunPos | null) => void;
  prev: RunPos | null;
  next: RunPos | null;
  slug: string;
  /** A set opened in the view's own tabs: the slide row goes there too. */
  onBrowseSet?: (setId: string) => void;
  /** Leading the band with no screen (the Band circle): this phone has the
   *  video's sound and reports where it is, there's nothing to clear, and
   *  the band's count and link show above. */
  lead?: boolean;
}) {
  const sets = useLibrary((s) => s.sets ?? NO_SETS);
  const live = useLive();
  const clock = useVideoClock();
  // A set can sit in a gathering twice; it gets one tab, as on the band page.
  const phoneSets = useMemo(
    () => [...new Set(setIds)].flatMap((id) => (sets[id] ? [toPhoneSet(sets[id])] : [])),
    [setIds, sets],
  );
  const { setId, slideId, slideOcc } = live;
  const viewerLive = useMemo(
    () => (setId && slideId ? { setId, slideId, slideOcc } : null),
    [setId, slideId, slideOcc],
  );
  const leadBySet = useGatheringSections((s) => s.lead[gatheringId] ?? NO_LEAD);
  const setLead = (bySet: LeadBySet) => {
    if (!gatheringId) return;
    useGatheringSections.getState().setLead(gatheringId, bySet);
    void useLibrary.getState().pushLeadChords(gatheringId, bySet);
  };
  const qrUrl = typeof window !== "undefined" ? bandLinkUrl(window.location.origin, slug) : "";
  // The slide tapped: in the live set's place when the set sits there twice.
  const pick = (pickedSet: string, pickedSlide: string, occ: number) => {
    const at = run.filter(
      (p) => p.setId === pickedSet && p.slideId === pickedSlide && p.occ === occ,
    );
    go(at.find((p) => p.slot === run[liveAt]?.slot) ?? at[0] ?? null);
  };
  const liveIsVideo =
    !!setId && sets[setId]?.slides.find((s) => s.id === slideId)?.kind === "video";
  const playing = isVideoPlaying(live);
  const ARROW =
    "flex h-14 flex-1 items-center justify-center rounded-full bg-foreground text-background active:opacity-80 disabled:opacity-30";
  const MIDDLE = "flex h-14 w-20 shrink-0 items-center justify-center rounded-full";
  return (
    <div className="flex min-h-0 flex-1 flex-col duration-200 animate-in fade-in-0">
      {lead && <BandStatus slug={slug} />}
      <div className="mt-2 min-h-0 flex-1 overflow-hidden border-t border-foreground/15">
        <PhoneViewer
          sets={phoneSets}
          embedded
          live={viewerLive}
          prefsScope="band"
          hiddenBySet={hidden}
          arrangementsBySet={arranged}
          video={
            lead
              ? {
                  cmd: live.videoCmd,
                  onTime: (current, duration) =>
                    useVideoTime.setState({ slideId: live.slideId, current, duration }),
                  onEnded: () => live.videoFinished(),
                }
              : { cmd: live.videoCmd, clock }
          }
          onPick={pick}
          leadBySet={leadBySet}
          onLeadChange={setLead}
          onActiveChange={onBrowseSet}
          qrUrl={qrUrl}
        />
      </div>
      <div className="flex shrink-0 gap-3 px-4 pb-4 pt-3">
        <button
          type="button"
          disabled={!prev}
          onClick={() => go(prev)}
          className={ARROW}
          aria-label="Previous slide"
          title="Previous slide"
        >
          <ChevronLeft className="h-8 w-8" />
        </button>
        {liveIsVideo ? (
          <button
            type="button"
            onClick={() => {
              haptic("firm");
              live.setVideoPlaying(!playing);
            }}
            className={`${MIDDLE} border border-foreground active:bg-foreground/15`}
            title={playing ? "Pause video" : "Play video"}
            aria-label={playing ? "Pause video" : "Play video"}
          >
            {playing ? <Pause className="h-7 w-7" /> : <Play className="h-7 w-7" />}
          </button>
        ) : lead ? null : (
          <button
            type="button"
            onClick={() => {
              haptic("firm");
              live.toggleBlackout();
            }}
            className={`${MIDDLE} mono text-xs uppercase tracking-wider ${
              live.blackout
                ? "bg-[var(--brand-red)] text-[var(--brand-white)]"
                : "border border-foreground active:bg-foreground/15"
            }`}
            aria-pressed={live.blackout}
          >
            Clear
          </button>
        )}
        <button
          type="button"
          disabled={!next}
          onClick={() => go(next)}
          className={ARROW}
          aria-label="Next slide"
          title="Next slide"
        >
          <ChevronRight className="h-8 w-8" />
        </button>
      </div>
    </div>
  );
}

/** Leading the band: how many are following (or that the band is off, with
 *  a way back on), Reconnecting after a drop, and the band link to share.
 *  Placeholder look and wording. */
function BandStatus({ slug }: { slug: string }) {
  const band = useRemote((s) => s.band);
  const reconnecting = useRemote((s) => s.reconnecting);
  const url = typeof window !== "undefined" ? bandLinkUrl(window.location.origin, slug) : "";
  const LABEL = "mono text-[10px] uppercase tracking-wider";
  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-3 px-4">
      {reconnecting ? (
        <span className={`${LABEL} text-[var(--brand-red)]`}>Reconnecting</span>
      ) : band.on ? (
        <span role="status" className={LABEL}>
          {band.n} connected
        </span>
      ) : (
        <button
          type="button"
          onClick={() => useRemote.getState().setBand(true)}
          onPointerUp={(e) => e.currentTarget.blur()}
          className={`${LABEL} rounded-full border border-foreground px-3 py-1.5 active:bg-foreground/15`}
        >
          Band off · Turn on
        </button>
      )}
      <CopyLinkButton url={url} label="Copy band link" />
    </div>
  );
}

/**
 * The desktop presenter's Band view: the band view in a phone-sized frame,
 * centred in the main area like the Phone view. While the band is off it's a
 * preview only (valiantchan's rule): out of reach (inert: no clicks or
 * focus), with a tooltip saying to turn the band on first. The presenter
 * turns its keys and pedal off too.
 *
 * Placeholder: the frame and the tooltip's wording.
 */
export function BandViewFrame({
  previewOnly,
  children,
}: {
  previewOnly: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="absolute bottom-0 left-1/2 top-0 flex -translate-x-1/2 flex-col overflow-hidden rounded-[2rem] border border-foreground/25 bg-background"
      style={{ width: 380 }}
    >
      <div inert={previewOnly} className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
      {previewOnly && (
        <TooltipProvider delayDuration={150}>
          <Tooltip>
            <TooltipTrigger asChild>
              <div
                data-testid="band-preview-cover"
                aria-label="Band view preview: turn the band on to use it"
                className="absolute inset-0 cursor-not-allowed"
              />
            </TooltipTrigger>
            <TooltipContent side="right">Turn the band on to use the band view.</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </div>
  );
}
