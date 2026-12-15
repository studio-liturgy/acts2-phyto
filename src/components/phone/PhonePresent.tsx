import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import {
  CaseSensitive,
  CaseUpper,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Settings,
} from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
} from "react";
import { PhoneBackHeader, PhoneScreen } from "@/components/phone/PhoneChrome";
import { SlideView } from "@/components/SlideView";
import { BandControls, BandToggle } from "@/components/BandControls";
import { PhoneViewer } from "@/components/PhoneViewer";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { RemoteIcon } from "@/components/RemoteIcon";
import { NumberStepper } from "@/components/NumberStepper";
import { SongLanguageBar } from "@/components/SongLanguageBar";
import { AutoAdvanceStepper, LoopSwitches } from "@/components/MediaTemplateEditor";
import {
  PhoneBackgroundControls,
  PhoneTemplateControls,
} from "@/components/phone/PhoneSlideControls";
import { MediaAutoAdvance } from "@/components/MediaAutoAdvance";
import { TapRange } from "@/components/TapRange";
import { VideoBar } from "@/components/VideoBar";
import { FONT_OPTIONS } from "@/lib/template-fonts";
import { SLIDE_ASPECTS } from "@/lib/background";
import { prepareImageFile } from "@/lib/image-upload";
import { reapplyChords, stripChordsRaw } from "@/lib/chords";

import { kindLiveColor } from "@/lib/kind-live";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { editedLangLines, songLangs } from "@/lib/multiling";
import { visibleVersions } from "@/lib/versions";
import type { Set as PhytoSet } from "@/lib/types";
import { useAccountSlug } from "@/hooks/use-account-slug";
import { useWakeLock } from "@/hooks/use-wake-lock";
import { arrangedEntries, effectiveArrangement, sectionOptions } from "@/lib/arrangements";
import { centeredTabScroll } from "@/lib/phone-viewer";
import { isLiveNow } from "@/lib/live-session";
import {
  NO_GATHERINGS,
  NO_IDS,
  NO_SETS,
  presentChoices,
  presentGatheringId,
} from "@/lib/phone-layout";
import { useExternalDisplay, useLocalPresent } from "@/lib/local-present";
import { haptic } from "@/lib/haptics";
import { useNativeApp } from "@/hooks/use-native-app";
import { useNoAccount } from "@/lib/no-account";
import { useIsSignedIn } from "@/lib/authStore";
import { useRemote } from "@/lib/remote-client";
import { usePedal } from "@/hooks/use-pedal";
import { pedalVideo } from "@/lib/pedal";
import { bandLinkUrl, screenLinkUrl } from "@/lib/remote-protocol";
import { toPhoneSet } from "@/lib/gathering-phone-sets";
import { listenVideoTime, useVideoClock, useVideoTime } from "@/lib/video-time";
import {
  centredIndex,
  gatheringRun,
  remapRunIndex,
  runIndex,
  runKey,
  slotSections,
  stepRun,
  type RunPos,
} from "@/lib/remote-run";
import {
  gatheringSectionsReady,
  isVideoPlaying,
  loadGatheringSections,
  useGatheringSections,
  useLibrary,
  useLive,
  useScriptureTemplateDraft,
  useSongTemplateDraft,
} from "@/lib/store";

// Present from a phone (n133): the phone as the remote. The Remote button,
// then the screen link (QR code and link) until a screen connects, then the
// controls: Controls (a preview row, Previous / Next, Stop, video) and Slides
// (every slide in play order). Both views share one browse position.

const NONE: Record<string, string[]> = {};
const SECTION_TINTS = ["var(--brand-blue)", "var(--brand-green)", "var(--brand-orange)"];
// The Go live sheet's note: full width, at the foot of the screen.
const NOTE =
  "mono mt-8 w-full text-[10px] uppercase leading-snug tracking-wider text-foreground/80";
// The same note before and after tapping Remote.
const REMOTE_NOTE =
  "Open the screen link on a computer or device connected to your TV or projector. Control the slides from this phone.";
// Present from this device: iOS mirrors the phone's own screen to the TV
// whenever phyto isn't the app in front. A pop-up once the TV connects.
const MIRRORING_TITLE = "Keep phyto open";
const MIRRORING_NOTE =
  "Switching to another app shows your phone's screen on the TV until you come back to phyto.";
/** Whether this TV connection has had its pop-up (module level, so coming
 *  back to the Present tab doesn't show it again). */
let tvWarned = false;

export function PhonePresent() {
  const gatherings = useLibrary((s) => s.gatherings ?? NO_GATHERINGS);
  const gatheringOrder = useLibrary((s) => s.gatheringOrder ?? NO_IDS);
  const liveId = presentGatheringId(gatheringOrder, gatherings, isLiveNow);
  const g = liveId ? gatherings[liveId] : null;
  const share = useAccountSlug({
    scope: { groupId: g?.group_id ?? null },
    seed: g?.share_token ?? "",
    enabled: !!g,
  });
  const status = useRemote((s) => s.status);
  const remoteSlug = useRemote((s) => s.slug);
  const remoteGathering = useRemote((s) => s.gatheringId);
  const leading = useRemote((s) => s.leading);
  const isSignedIn = useIsSignedIn();
  const nativeApp = useNativeApp() !== null;
  const noAccount = useNoAccount() && !isSignedIn;
  const localId = useLocalPresent((s) => s.gatheringId);
  // Without an account (the app) there's one gathering, presented from this
  // device with no going live.
  const ownId = noAccount ? (gatheringOrder.find((id) => gatherings[id]) ?? null) : null;
  const targetId = liveId ?? ownId;
  const choices = presentChoices({ nativeApp, signedIn: isSignedIn, live: !!liveId });

  // Follow the live gathering: another one going live moves the remote over;
  // a different link (another workspace) disconnects it.
  useEffect(() => {
    if (status === "idle" || status === "denied") return;
    if (!liveId || !share.slug || share.slug !== remoteSlug) {
      if (share.slug && share.slug !== remoteSlug) useRemote.getState().stop();
      return;
    }
    if (liveId !== remoteGathering) useRemote.getState().start(liveId, share.slug);
  }, [status, liveId, share.slug, remoteSlug, remoteGathering]);

  useWakeLock(status !== "idle" || !!localId || leading);
  const loaded = useLibrary((s) => s.libraryLoaded);

  if (!loaded) {
    return <PhoneScreen tab="present">{null}</PhoneScreen>;
  }
  if (localId && gatherings[localId]) {
    // Live, the band can follow this device too.
    return (
      <LocalPresent
        gatheringId={localId}
        slug={localId === liveId ? (share.slug ?? undefined) : undefined}
      />
    );
  }
  if (!targetId) return <Navigate to="/" search={{ tab: "gatherings" }} replace />;

  if (leading && remoteGathering && remoteSlug) {
    return <BandLead gatheringId={remoteGathering} slug={remoteSlug} />;
  }

  if (status === "idle" || status === "denied") {
    const startRemote = () =>
      liveId && share.slug && useRemote.getState().start(liveId, share.slug);
    const startPresent = () => useLocalPresent.getState().start(targetId);
    const startBand = () =>
      liveId && share.slug && useRemote.getState().leadBand(liveId, share.slug);
    // The circles offered, glowing in turn: Present (this device) only in
    // the app; Remote and Band with a gathering live. Placeholder: Band's
    // circle and its words are still to be designed.
    const circles = [
      choices.present && { label: "Present", arcText: "From this device", onClick: startPresent },
      choices.remote && {
        label: "Remote",
        arcText: "Control another device's screen",
        onClick: startRemote,
        disabled: !share.slug,
      },
      choices.band && {
        label: "Band",
        arcText: "Lead the band with no screen",
        onClick: startBand,
        disabled: !share.slug,
      },
    ].filter((c) => !!c);
    // One in the middle; two corner to corner; three zigzagging down.
    const places =
      circles.length === 1
        ? ["left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(92cqw,80cqh)]"]
        : circles.length === 2
          ? ["right-0 top-0 w-[min(84cqw,54cqh)]", "bottom-0 left-0 w-[min(84cqw,54cqh)]"]
          : [
              "right-0 top-0 w-[min(66cqw,38cqh)]",
              "left-0 top-1/2 -translate-y-1/2 w-[min(66cqw,38cqh)]",
              "bottom-0 right-0 w-[min(66cqw,38cqh)]",
            ];
    const browserOnly = !choices.present;
    return (
      <PhoneScreen tab="present">
        <div
          className={`flex h-full flex-col pb-6 pt-[calc(env(safe-area-inset-top,0px)+1.25rem)] ${
            browserOnly ? "px-6" : "px-4"
          }`}
        >
          <div className="relative min-h-0 flex-1 [container-type:size]">
            {circles.map((c, i) => (
              <PresentCircle
                key={c.label}
                label={c.label}
                arcText={c.arcText}
                onClick={c.onClick}
                disabled={c.disabled}
                phase={i / circles.length}
                className={`absolute ${places[i]}`}
              />
            ))}
          </div>
          {status === "denied" ? (
            <p className={NOTE}>Couldn't connect as the remote. Sign in again, then tap Remote.</p>
          ) : (
            browserOnly && <p className={NOTE}>{REMOTE_NOTE}</p>
          )}
        </div>
      </PhoneScreen>
    );
  }

  return <RemoteView gatheringId={liveId ?? targetId} slug={share.slug ?? remoteSlug ?? ""} />;
}

/** A big filled circle with its word in the middle and a line of small mono
 *  capitals travelling slowly around the outside edge, nonstop. */
function PresentCircle({
  label,
  arcText,
  onClick,
  disabled = false,
  phase = 0,
  className = "",
}: {
  label: string;
  arcText: string;
  onClick: () => void;
  disabled?: boolean;
  /** Where in the 8 s pulse this circle glows, as a share of it (the circles
   *  glow in turn), and where on the ring its words start. */
  phase?: number;
  className?: string;
}) {
  const id = `ring-${label.toLowerCase()}`;
  // In a 100 x 100 box: the circle has radius 38; the words ride a ring of
  // radius 43 just outside it, starting at the top, going clockwise.
  return (
    <div className={`aspect-square ${className}`}>
      <div className="relative h-full w-full">
        <svg
          viewBox="0 0 100 100"
          className="pointer-events-none absolute inset-0 h-full w-full animate-[spin_40s_linear_infinite] overflow-visible text-foreground motion-reduce:animate-none"
          aria-hidden
        >
          <defs>
            <path id={id} d="M 50 7 A 43 43 0 1 1 49.99 7" fill="none" />
          </defs>
          <text
            className="mono uppercase"
            fill="currentColor"
            style={{ fontSize: 4.2, letterSpacing: "0.08em" }}
          >
            <textPath href={`#${id}`} startOffset={`${phase * 100}%`}>
              {arcText}
            </textPath>
          </text>
        </svg>
        <button
          type="button"
          disabled={disabled}
          onClick={onClick}
          aria-label={`${label}: ${arcText}`}
          style={phase ? { animationDelay: `${-8 * phase}s` } : undefined}
          className="mono absolute inset-[12%] flex animate-[present-glow_8s_cubic-bezier(0.83,0,0.17,1)_infinite] items-center justify-center rounded-full bg-foreground text-sm uppercase tracking-wider text-background transition active:opacity-80 disabled:opacity-40"
        >
          {label}
        </button>
      </div>
    </div>
  );
}

/** The gathering's name and its edit circle, in the bar over the controls. */
function GatheringTitle({ gatheringId }: { gatheringId: string }) {
  const g = useLibrary((s) => s.gatherings[gatheringId]);
  return (
    <span className="flex min-w-0 items-center gap-0.5">
      <span className="mr-0.5 min-w-0 truncate text-xl tracking-[-0.045em]">{g?.name}</span>
      {/* Edit the gathering, coming back here (as from the live link). */}
      <Link
        to="/present"
        search={{ gathering: gatheringId, remote: true }}
        className="pill flex h-9 w-9 shrink-0 items-center justify-center transition active:bg-foreground/15"
        title="Edit gathering"
        aria-label="Edit gathering"
      >
        <Pencil className="h-4 w-4" />
      </Link>
    </span>
  );
}

// Present from this device: the steps page until a TV connects (like the
// screen link page before a screen connects), then the controls.
/** iOS's Screen Mirroring glyph (two overlapping screens, the front one on the right), drawn in lucide's
 *  style: Apple's own symbols can't be used on the web. */
function ScreenMirroringIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M16 6V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h1" />
      <rect x="8" y="9" width="13" height="11" rx="2" />
    </svg>
  );
}

const TV_STEPS: { key: string; label: ReactNode }[] = [
  { key: "control-center", label: "Open Control Center" },
  {
    key: "mirroring",
    label: (
      <span className="flex items-center gap-2">
        Tap <ScreenMirroringIcon className="h-5 w-5 shrink-0" /> Screen Mirroring
      </span>
    ),
  },
  { key: "airplay", label: "Select your AirPlay device" },
];

/** True once a TV is connected; a disconnect only counts after 2 s, so a
 *  blip doesn't flash the steps page. */
function useTvConnected(): boolean {
  const tv = useExternalDisplay() === true;
  const [shown, setShown] = useState(tv);
  useEffect(() => {
    if (tv) {
      setShown(true);
      return;
    }
    const t = setTimeout(() => setShown(false), 2000);
    return () => clearTimeout(t);
  }, [tv]);
  return shown;
}

/** Present from this device: the Remote's controls, driving this phone's own
 *  live slides, which the app puts on a TV connected by AirPlay or a cable.
 *  Until a TV connects (and again if it drops), the steps to connect one. */
function LocalPresent({ gatheringId, slug }: { gatheringId: string; slug?: string }) {
  const tv = useTvConnected();
  // Live, this phone drives the room as the desktop presenter does, so the
  // band follows it; the TV's own window reports where a video is, for the
  // band to play along.
  useEffect(() => {
    if (slug) useRemote.getState().joinAsPresenter(gatheringId, slug);
  }, [gatheringId, slug]);
  useEffect(() => listenVideoTime(), []);
  // Once per TV connection (not on every visit to the tab): a pop-up that
  // iOS shows the phone's own screen on the TV while another app is open.
  const [warn, setWarn] = useState(false);
  const [seenTv, setSeenTv] = useState(tv);
  if (seenTv !== tv) {
    setSeenTv(tv);
    if (!tv) tvWarned = false;
    else if (!tvWarned) {
      tvWarned = true;
      setWarn(true);
    }
  }
  // (The connect / disconnect rhythms play from lib/local-present.ts, on any tab.)
  const stop = () => {
    tvWarned = false;
    useLocalPresent.getState().stop();
    useLive.getState().clearLive();
  };
  if (!tv) {
    return (
      <PhoneScreen tab="present">
        <div className="flex h-full flex-col items-center justify-center px-6 pb-6 pt-[env(safe-area-inset-top,0px)]">
          {/* Cancel spans the steps' own width. */}
          <div className="flex flex-col">
            <ol className="flex flex-col gap-5">
              {TV_STEPS.map((step, i) => (
                <li
                  key={step.key}
                  className="mono flex items-center gap-4 text-sm uppercase tracking-wider"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-foreground text-xs">
                    {i + 1}
                  </span>
                  {step.label}
                </li>
              ))}
            </ol>
            {/* Nothing is on a TV yet, so Cancel needs no asking. */}
            <button
              type="button"
              onClick={stop}
              className="mono mt-12 w-full rounded-full border border-[var(--brand-red)] py-3 text-xs uppercase tracking-wider text-[var(--brand-red)] transition active:bg-[var(--brand-red)] active:text-[var(--brand-white)]"
            >
              Cancel
            </button>
          </div>
        </div>
      </PhoneScreen>
    );
  }
  const header = (
    <PhoneBackHeader
      back="/"
      title={<GatheringTitle gatheringId={gatheringId} />}
      actions={
        <ConfirmPill
          label="Disconnect"
          title="Disconnect the TV?"
          body="The TV goes black until you present again."
          onConfirm={stop}
        />
      }
    />
  );
  return (
    <PhoneScreen header={header} scroll={false}>
      <Deck gatheringId={gatheringId} slug={slug} />
      <AlertDialog open={warn} onOpenChange={setWarn}>
        <AlertDialogContent className="gap-0 rounded-3xl p-8">
          <AlertDialogTitle className="text-2xl font-normal leading-tight">
            {MIRRORING_TITLE}
          </AlertDialogTitle>
          <AlertDialogDescription className="mt-4 text-base text-foreground">
            {MIRRORING_NOTE}
          </AlertDialogDescription>
          <div className="mt-8 flex gap-3">
            <button
              type="button"
              onClick={() => setWarn(false)}
              className="mono uppercase flex-1 rounded-full bg-foreground py-2 text-sm text-background"
            >
              OK
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </PhoneScreen>
  );
}

function RemoteView({ gatheringId, slug }: { gatheringId: string; slug: string }) {
  const status = useRemote((s) => s.status);
  // The last screen closing goes back to the link page.
  const showControls = status === "connected";
  // Connected: back to Gatherings (the remote stays connected), the
  // gathering's name in the gathering editor's smaller bar with its line
  // underneath, Disconnect on the right. Before that: Present, like the tab.
  const header = showControls ? (
    <PhoneBackHeader
      back="/"
      title={<GatheringTitle gatheringId={gatheringId} />}
      actions={<DisconnectButton />}
    />
  ) : undefined;

  return (
    // Connected, the remote fills the screen itself and its Controls /
    // Settings tabs take the bottom bar's place.
    <PhoneScreen tab={showControls ? undefined : "present"} header={header} scroll={!showControls}>
      {showControls ? <Deck gatheringId={gatheringId} slug={slug} /> : <ScreenLink slug={slug} />}
    </PhoneScreen>
  );
}

/** Before a screen connects: the screen link to open on the TV's device. */
function ScreenLink({ slug }: { slug: string }) {
  const url =
    slug && typeof window !== "undefined" ? screenLinkUrl(window.location.origin, slug) : "";
  const canShare = typeof navigator !== "undefined" && !!navigator.share;
  return (
    // The same frame as the Remote button's screen, so the note sits in the
    // same place: the QR code about mid-screen, then the link, then Share.
    <div className="flex h-full flex-col px-6 pb-6 pt-[env(safe-area-inset-top,0px)]">
      <div className="flex flex-1 flex-col items-center justify-center">
        <div className="rounded-2xl bg-white p-3">
          <QRCodeCanvas
            value={url || "https://phyto.live/"}
            size={180}
            fgColor="#212121"
            bgColor="#ffffff"
          />
        </div>
        <div className="mt-8 flex w-full items-center overflow-hidden rounded-full border border-foreground">
          <span
            className={`flex-1 truncate px-4 font-mono text-sm uppercase ${url ? "text-foreground" : "text-muted-foreground"}`}
          >
            {url || "Loading link"}
          </span>
          <CopyLinkButton url={url} />
        </div>
        {canShare && (
          <button
            type="button"
            disabled={!url}
            onClick={() => navigator.share({ url }).catch(() => {})}
            className="mono mt-3 w-full rounded-full bg-foreground py-3 text-xs uppercase tracking-wider text-background transition active:opacity-80 disabled:opacity-40"
          >
            Share link
          </button>
        )}
        {/* No screen yet, so Cancel needs no asking. */}
        <button
          type="button"
          onClick={() => useRemote.getState().stop()}
          className="mono mt-3 w-full rounded-full border border-[var(--brand-red)] py-3 text-xs uppercase tracking-wider text-[var(--brand-red)] transition active:bg-[var(--brand-red)] active:text-[var(--brand-white)]"
        >
          Cancel
        </button>
      </div>
      <p className={NOTE}>{REMOTE_NOTE}</p>
    </div>
  );
}

/** Disconnect: beside the gathering's name once connected. Asks first, like
 *  End Session. (Before a screen connects, the link page has Cancel.) */
function DisconnectButton() {
  return (
    <ConfirmPill
      label="Disconnect"
      title="Disconnect the remote?"
      body="The screen goes black until a remote connects again. The gathering stays live."
      onConfirm={() => useRemote.getState().stop()}
    />
  );
}

/** A red outlined pill that asks first (a copy of End this session). */
function ConfirmPill({
  label,
  title,
  body,
  onConfirm,
  wide = false,
}: {
  label: string;
  title: string;
  body: string;
  onConfirm: () => void;
  wide?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setAsking(true)}
        className={`mono flex items-center justify-center rounded-full border border-[var(--brand-red)] uppercase tracking-wider text-[var(--brand-red)] transition active:bg-[var(--brand-red)] active:text-[var(--brand-white)] ${
          wide ? "w-full py-3 text-xs" : "h-8 px-3 text-[10px]"
        }`}
      >
        {label}
      </button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent className="gap-0 rounded-3xl p-8">
          <AlertDialogTitle className="text-2xl font-normal leading-tight">
            {title}
          </AlertDialogTitle>
          <AlertDialogDescription className="mt-4 text-base text-foreground">
            {body}
          </AlertDialogDescription>
          <div className="mt-8 flex gap-3">
            <button
              type="button"
              onClick={() => {
                setAsking(false);
                onConfirm();
              }}
              className="mono uppercase flex-1 rounded-full bg-foreground py-2 text-sm text-background"
            >
              {label}
            </button>
            <button
              type="button"
              onClick={() => setAsking(false)}
              className="mono uppercase flex-1 rounded-full border border-foreground py-2 text-sm"
            >
              Cancel
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The browse position (an index into the run). Module level, so leaving
 *  Present and coming back keeps it. */
let sharedBrowse = -1;
/** The Controls view's open tab, kept the same way. "band" is the band view,
 *  there only while the band is on (else the controls show). */
type RemoteTab = "controls" | "band" | "settings";
let sharedTab: RemoteTab = "controls";

/**
 * The band view, in the remote's own controls while the band is on: the
 * gathering as the musicians see it, following the live slide, in the space
 * under the slide row (which stays as it is). A tap on a slide puts it live;
 * its own Previous and Next stay in thumb reach, with Clear between them,
 * or Play / Pause while a video is live. Videos play along muted: the
 * screen has the sound.
 *
 * Placeholder: the look of the controls is still to come.
 */
function BandView({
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

/** Present's Band circle: leading the band from this phone with no screen.
 *  The band view fills the screen under the gathering's name, following and
 *  driving the live slide (a tap, Previous / Next, a pedal); Stop turns the
 *  band off and leaves. */
function BandLead({ gatheringId, slug }: { gatheringId: string; slug: string }) {
  const header = (
    <PhoneBackHeader
      back="/"
      title={<GatheringTitle gatheringId={gatheringId} />}
      actions={
        <ConfirmPill
          label="Stop"
          title="Turn the band off?"
          body="Everyone following the band link is disconnected."
          onConfirm={() => useRemote.getState().endBand()}
        />
      }
    />
  );
  return (
    <PhoneScreen header={header} scroll={false}>
      <Deck gatheringId={gatheringId} slug={slug} lead />
    </PhoneScreen>
  );
}

/** Once a screen has connected: the remote. */
// Exported for its tests (band-lead.test.tsx).
export function Deck({
  gatheringId,
  slug,
  lead = false,
}: {
  gatheringId: string;
  slug?: string;
  /** Leading the band with no screen: the band view alone. */
  lead?: boolean;
}) {
  const g = useLibrary((s) => s.gatherings[gatheringId]);
  const sets = useLibrary((s) => s.sets ?? NO_SETS);
  const hidden = useGatheringSections((s) => s.hidden[gatheringId]) ?? NONE;
  const arranged = useGatheringSections((s) => s.arranged[gatheringId]) ?? NONE;
  useEffect(() => {
    if (!gatheringSectionsReady(useGatheringSections.getState(), gatheringId)) {
      void loadGatheringSections(gatheringId);
    }
  }, [gatheringId]);
  const setIds = g?.setIds ?? NO_IDS;
  const run = useMemo(
    () => gatheringRun(setIds, sets, arranged, hidden),
    [setIds, sets, arranged, hidden],
  );
  const live = useLive();
  const liveAt = runIndex(run, live);
  // Every live change from the remote is the firm tap (his pick: the remote
  // is the most clicky; Previous feels the same as Next).
  const go = (p: RunPos | null) => {
    if (!p) return;
    haptic("firm");
    live.go(p.setId, p.slideId, p.occ);
  };
  // A foot pedal or page turner paired with this phone: Next / Previous,
  // hands free, the same as the big arrows. A video slide plays first, the
  // way the desktop presenter does it (lib/pedal.ts).
  usePedal(
    (a) => {
      if ("video" in a) {
        haptic("firm");
        live.setVideoPlaying(a.video === "play");
      } else go(stepRun(run, liveAt, a.step));
    },
    {
      video: () => {
        const slide = live.setId
          ? sets[live.setId]?.slides.find((s) => s.id === live.slideId)
          : undefined;
        return pedalVideo(slide?.kind, isVideoPlaying(live), !!live.videoEnded);
      },
    },
  );

  return (
    <>
      <MediaAutoAdvance />
      {lead && slug ? (
        <div className="flex h-full flex-col">
          <BandView
            setIds={setIds}
            run={run}
            liveAt={liveAt}
            arranged={arranged}
            hidden={hidden}
            go={go}
            prev={stepRun(run, liveAt, -1)}
            next={stepRun(run, liveAt, 1)}
            slug={slug}
            lead
          />
        </div>
      ) : (
        <Controls
          setIds={setIds}
          run={run}
          liveAt={liveAt}
          go={go}
          arranged={arranged}
          hidden={hidden}
          slug={slug}
        />
      )}
    </>
  );
}

function StatusLine() {
  const reconnecting = useRemote((s) => s.reconnecting);
  // Space kept, so the controls never jump when it appears.
  return (
    <p className="mono h-4 text-center text-[10px] uppercase tracking-wider text-[var(--brand-red)]">
      {reconnecting ? "Reconnecting" : ""}
    </p>
  );
}

/** The template a set's slides are drawn with, as in the presenter: the
 *  Song or Scripture Template (or its draft), else the set's own. */
function useSetTemplate(set: PhytoSet | undefined) {
  const songTemplate = useLibrary((s) => s.songTemplate);
  const songDraft = useSongTemplateDraft((s) => s.draft);
  const scriptureTemplate = useLibrary((s) => s.scriptureTemplate);
  const scriptureDraft = useScriptureTemplateDraft((s) => s.draft);
  if (!set) return undefined;
  return set.kind === "song"
    ? (songDraft ?? songTemplate)
    : set.kind === "scripture" || set.kind === "message"
      ? (scriptureDraft ?? scriptureTemplate)
      : set.template;
}

/** A slide thumbnail as the presenter shows it: a 2px border inside the
 *  box (the kind's colour when live, white in dark mode; never clipped), and
 *  its number with the live dot in the corner. Drawn with the current
 *  templates, so template changes show here too. */
function Thumb({
  set,
  slideIndex,
  isLive,
  onClick,
  className = "",
  label,
}: {
  set: PhytoSet;
  slideIndex: number;
  isLive: boolean;
  onClick: () => void;
  className?: string;
  label: string;
}) {
  const slide = set.slides[slideIndex];
  const template = useSetTemplate(set);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`relative block overflow-hidden rounded-lg border-2 text-left ${
        isLive ? "border-[var(--live-color)] dark:border-foreground" : "border-transparent"
      } ${className}`}
      style={isLive ? ({ "--live-color": kindLiveColor(set.kind) } as CSSProperties) : undefined}
    >
      <SlideView
        slide={slide}
        versions={visibleVersions(set)}
        variant="thumb"
        template={template}
      />
      <span className="mono absolute left-1.5 top-1.5 flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-[10px] text-white">
        {isLive && (
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: kindLiveColor(set.kind) }}
          />
        )}
        {slideIndex + 1}
      </span>
    </button>
  );
}

/**
 * The browsed set's sections as one row of big chips in their colours that
 * scrolls sideways, keeping the section in view centred as the slides move.
 * The live section has a white outline.
 */
function SectionRow({
  sections,
  labels,
  liveAt,
  browse,
  onPick,
}: {
  sections: { entryKey: string; sectionKey: string; start: number; end: number }[];
  labels: Map<string, { label: string; index: number }>;
  liveAt: number;
  browse: number;
  onPick: (start: number) => void;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const current = sections.findIndex((sec) => browse >= sec.start && browse <= sec.end);
  // The section in view is centred where it can be; the row starts flush
  // left. A new set (the row is new) jumps straight there, no glide.
  const placed = useRef(false);
  useEffect(() => {
    const row = rowRef.current;
    const el = row?.children[current] as HTMLElement | undefined;
    if (!row || !el) return;
    row.scrollTo({
      left: centeredTabScroll(el.offsetLeft, el.offsetWidth, row.clientWidth, row.scrollWidth),
      behavior: placed.current ? "smooth" : "instant",
    });
    placed.current = true;
  }, [current]);
  return (
    <div ref={rowRef} className="relative flex gap-3 overflow-x-auto px-4 [scrollbar-width:none]">
      {sections.map((sec) => {
        const opt = labels.get(sec.sectionKey);
        const tint = SECTION_TINTS[(opt?.index ?? 0) % SECTION_TINTS.length];
        const isLive = liveAt >= sec.start && liveAt <= sec.end;
        return (
          <button
            key={sec.entryKey}
            type="button"
            onClick={() => onPick(sec.start)}
            className={`mono flex h-14 min-w-[43%] shrink-0 items-center justify-center whitespace-nowrap rounded-full border-2 px-6 text-sm uppercase tracking-wider text-[var(--brand-white)] ${
              isLive ? "border-white" : "border-transparent"
            }`}
            style={{ backgroundColor: tint }}
          >
            {opt?.label ?? "Untitled"}
          </button>
        );
      })}
    </div>
  );
}

// Exported for its tests (remote-controls.test.tsx).
export function Controls({
  setIds,
  run,
  liveAt,
  go,
  arranged,
  hidden,
  slug,
}: {
  setIds: string[];
  run: RunPos[];
  liveAt: number;
  go: (p: RunPos | null) => void;
  /** The gathering's song arrangements and hidden sections, by set id: the
   *  band view plays each song in the same order as the slides. */
  arranged: Record<string, string[]>;
  hidden: Record<string, string[]>;
  /** The share slug the screens (and the band link) follow, when connected. */
  slug?: string;
}) {
  const sets = useLibrary((s) => s.sets ?? NO_SETS);
  const live = useLive();
  const rowRef = useRef<HTMLDivElement | null>(null);
  // Where to open: the shared browse position, else the live slide.
  const opening = () =>
    sharedBrowse >= 0 && sharedBrowse < run.length ? sharedBrowse : Math.max(0, liveAt);
  const [browse, setBrowse] = useState(opening);
  const [tab, setTab] = useState<RemoteTab>(() => sharedTab);
  // The band going on (here or on another device) opens the band view; the
  // remote icon goes back to the controls and the guitar to the band view,
  // the band staying on throughout.
  const bandOn = useRemote((s) => s.band.on) && !!slug;
  const [seenBand, setSeenBand] = useState(false);
  if (bandOn !== seenBand) {
    setSeenBand(bandOn);
    if (bandOn) setTab("band");
  }
  useEffect(() => {
    sharedTab = tab;
  }, [tab]);

  // Back to current slide only shows once the row has come to rest away
  // from the live slide: never while it glides there (across sections too)
  // or while a finger is still swiping.
  const [settled, setSettled] = useState(true);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Where a glide is headed (a quicknav tap, a new live slide). Until it
  // lands, the set name, quicknav and sections show that slide, not each
  // one the row passes on the way.
  const [target, setTarget] = useState<number | null>(null);
  const settleSoon = (ms: number) => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => {
      setSettled(true);
      setTarget(null);
      setFollowing(false);
    }, ms);
  };
  // A new live slide hides it in the same render, before the glide starts.
  // While the row follows a new live slide, reset stays off the whole way
  // (it lit up and faded on every Next); a finger on the row ends that.
  // The live slide by what it is, not where it sits in the run: an edit to
  // an earlier song moves every later slide's index without a new slide
  // going live, and following the index yanked the row back mid-browse.
  const liveKey = liveAt >= 0 && run[liveAt] ? runKey(run[liveAt]) : null;
  const [following, setFollowing] = useState(false);
  const [seenLive, setSeenLive] = useState(liveKey);
  if (seenLive !== liveKey) {
    setSeenLive(liveKey);
    setSettled(false);
    setFollowing(liveKey !== null);
  }
  useEffect(
    () => () => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
    },
    [],
  );

  const centreOn = (i: number, smooth: boolean) => {
    const row = rowRef.current;
    const el = row?.children[i] as HTMLElement | undefined;
    if (!row || !el) return;
    if (smooth) {
      setSettled(false);
      setTarget(i);
      // Rest is declared by the scroll events; this only covers a glide
      // that never starts (already in place).
      settleSoon(700);
    }
    row.scrollTo({
      left: el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2,
      behavior: smooth ? "smooth" : "instant",
    });
  };
  // Open on the shared browse position (or the live slide).
  useLayoutEffect(() => {
    centreOn(opening(), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A new live slide (a tap, Previous / Next, a section): the row follows it.
  const prevLive = useRef(liveKey);
  useEffect(() => {
    if (liveKey !== null && liveKey !== prevLive.current) centreOn(liveAt, true);
    else settleSoon(150);
    prevLive.current = liveKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey]);
  // The run rebuilt (a song edited, added or taken out): the row stays on
  // the same slides wherever those now sit.
  const runSig = useMemo(() => run.map(runKey).join("|"), [run]);
  const prevRun = useRef(run);
  useLayoutEffect(() => {
    const before = prevRun.current;
    prevRun.current = run;
    if (before === run) return;
    const at = remapRunIndex(before, run, target ?? browse);
    if (at >= 0) {
      sharedBrowse = at;
      setBrowse(at);
      setTarget(null);
      centreOn(at, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runSig]);
  const onScroll = () => {
    const row = rowRef.current;
    if (!row) return;
    setSettled(false);
    settleSoon(150);
    const items = Array.from(row.children).map((c) => {
      const el = c as HTMLElement;
      return { left: el.offsetLeft, width: el.offsetWidth };
    });
    const i = centredIndex(items, row.scrollLeft, row.clientWidth);
    if (i >= 0 && i !== browse) {
      // A finger swiping the row ticks on each slide it passes, like a
      // picker wheel; a glide to the live slide or a tapped set stays quiet.
      if (target === null && !following) haptic("select");
      sharedBrowse = i;
      setBrowse(i);
    }
  };

  const liveSlide =
    live.setId && live.slideId
      ? sets[live.setId]?.slides.find((s) => s.id === live.slideId)
      : undefined;
  // What the controls show: the glide's destination while gliding.
  const shown = target ?? browse;
  const browsed = run[shown];
  const onBand = tab === "band" && bandOn;
  // With the band off, the band view's place is the controls'.
  const shownTab: RemoteTab = tab === "band" && !bandOn ? "controls" : tab;
  const browsedSet = browsed ? sets[browsed.setId] : undefined;
  const playing = isVideoPlaying(live);
  const prev = stepRun(run, liveAt, -1);
  const next = stepRun(run, liveAt, 1);

  // The browsed set's sections in play order, on their colours.
  const sections = browsed && browsed.named ? slotSections(run, browsed.slot) : [];
  const labels = new Map(
    browsedSet ? sectionOptions(browsedSet.slides).map((o) => [o.key, o]) : [],
  );
  // Each slide's section colour in the row (named sections only), so the
  // slides of one section sit on one band.
  const tintOf = (p: RunPos) => {
    if (!p.named) return null;
    const d = sets[p.setId];
    const opt = d ? sectionOptions(d.slides).find((o) => o.key === p.sectionKey) : undefined;
    return SECTION_TINTS[(opt?.index ?? 0) % SECTION_TINTS.length];
  };

  // The mock-ups' proportions, as shares of the screen's width.
  const CIRCLE = "flex aspect-square items-center justify-center rounded-full transition";
  const liveIsVideo = liveSlide?.kind === "video";
  // The (edit) circle: Quick edit for a slide with words; otherwise straight
  // to the set editor.
  const [quickEdit, setQuickEdit] = useState(false);
  const browsedSlide =
    browsed && browsedSet ? browsedSet.slides.find((x) => x.id === browsed.slideId) : undefined;
  const navigate = useNavigate();
  const openSetEditor = () => {
    if (!browsedSet) return;
    void navigate({
      to: "/set/$setId",
      params: { setId: browsedSet.id },
      search: { redirectTo: "/?tab=present" },
    });
  };
  const onEdit = () => {
    if (browsedSlide && (browsedSlide.kind === "lyric" || browsedSlide.kind === "point")) {
      setQuickEdit(true);
    } else openSetEditor();
  };

  return (
    // The screen's whole height: the slides stay on top; under them the
    // Controls / Settings tabs (one always open). Controls sits at the foot,
    // in thumb reach; Settings scrolls.
    <div className="flex h-full flex-col overflow-x-hidden pt-1">
      <StatusLine />
      {run.length === 0 ? (
        <p className="mono px-6 py-16 text-center text-xs uppercase tracking-wider text-muted-foreground">
          This gathering has no slides yet.
        </p>
      ) : (
        <>
          <div className="shrink-0">
            {/* One row of slides, the browsed one in the middle and its
              neighbours faded, each section's slides on one band of its
              colour. Swiping only looks; a tap puts it live. */}
            <div
              ref={rowRef}
              onScroll={onScroll}
              onTouchStart={() => setFollowing(false)}
              className="relative mt-2 flex snap-x snap-mandatory overflow-x-auto px-[12.5%] [scrollbar-width:none]"
            >
              {run.map((p, i) => {
                const d = sets[p.setId];
                const at = d ? d.slides.findIndex((s) => s.id === p.slideId) : -1;
                const key = `${p.slot}:${p.slideId}:${p.occ}`;
                const prevP = run[i - 1];
                const nextP = run[i + 1];
                const first = !prevP || prevP.slot !== p.slot || prevP.entryKey !== p.entryKey;
                const last = !nextP || nextP.slot !== p.slot || nextP.entryKey !== p.entryKey;
                const tint = tintOf(p);
                return (
                  <div
                    key={key}
                    className={`w-3/4 shrink-0 snap-center p-1.5 ${first && i > 0 ? "ml-3" : ""} ${
                      first ? "rounded-l-xl" : ""
                    } ${last ? "rounded-r-xl" : ""}`}
                    style={
                      tint
                        ? { backgroundColor: `color-mix(in oklab, ${tint} 45%, transparent)` }
                        : undefined
                    }
                  >
                    {d && at >= 0 && (
                      <Thumb
                        set={d}
                        slideIndex={at}
                        isLive={i === liveAt}
                        onClick={() => go(p)}
                        label={`${d.name}, slide ${at + 1}`}
                        className={`w-full transition-opacity duration-200 ${
                          i === browse ? "opacity-100" : "opacity-50"
                        }`}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {/* The gathering's sets in a row, as on the /g live link: a tap
              brings that set's first slide to the middle of the row (looking
              only; nothing goes live). Stays put with the slides. The band
              view has its own tabs instead. */}
          {!onBand && (
            <SetTabs
              setIds={setIds}
              sets={sets}
              activeSlot={browsed?.slot ?? -1}
              onReset={() => centreOn(liveAt, true)}
              // Off only once the row rests on the live slide: never flickering
              // off and on while slides scroll past.
              resetDim={liveAt < 0 || following || (settled && shown === liveAt)}
              onPick={(slot) => {
                const i = run.findIndex((p) => p.slot === slot);
                if (i >= 0) {
                  haptic("tap");
                  // Glides the slide row there; nothing goes live.
                  centreOn(i, true);
                }
              }}
            />
          )}
          {tab === "settings" ? (
            <div
              key="settings"
              className="min-h-0 flex-1 overflow-y-auto pb-8 duration-200 animate-in fade-in-0"
            >
              <RemoteSettings set={browsedSet} slug={slug} />
            </div>
          ) : onBand && slug ? (
            <BandView
              key="band"
              setIds={setIds}
              run={run}
              liveAt={liveAt}
              arranged={arranged}
              hidden={hidden}
              go={go}
              prev={prev}
              next={next}
              slug={slug}
              onBrowseSet={(setId) => {
                const i =
                  run[liveAt]?.setId === setId ? liveAt : run.findIndex((p) => p.setId === setId);
                if (i >= 0) centreOn(i, true);
              }}
            />
          ) : (
            // The mock-ups: a band for the sections (or the video's
            // playbar), then four big circles, (edit) Clear / (arrow)
            // (arrow), sized to fit the space left. The band keeps its
            // height when empty, so the circles never move.
            <div
              key="controls"
              className="min-h-0 flex-1 [container-type:size] duration-200 animate-in fade-in-0"
            >
              <div
                className="flex h-full flex-col justify-end gap-3 pb-4"
                style={
                  {
                    "--d":
                      "min(calc((100cqw - 2rem - 0.75rem) / 2), calc((100cqh - 4.5rem - 2.5rem) / 2))",
                  } as CSSProperties
                }
              >
                {/* A new set fades its sections in. */}
                <div
                  key={liveIsVideo ? "video" : (browsed?.slot ?? -1)}
                  className="flex h-[4.5rem] shrink-0 flex-col justify-center duration-300 animate-in fade-in-0"
                >
                  {liveIsVideo && liveSlide ? (
                    <div className="px-[4%]">
                      <VideoBar slideId={liveSlide.id} showTime />
                    </div>
                  ) : (
                    sections.length > 0 && (
                      <SectionRow
                        key={browsed?.slot ?? -1}
                        sections={sections}
                        labels={labels}
                        liveAt={liveAt}
                        browse={shown}
                        onPick={(start) => go(run[start] ?? null)}
                      />
                    )
                  )}
                </div>
                <div className="grid shrink-0 grid-cols-[var(--d)_var(--d)] justify-center gap-3">
                  {liveIsVideo ? (
                    // (reset) top right, (play/pause) bottom left.
                    <div className="relative h-[var(--d)] w-[var(--d)]">
                      <button
                        type="button"
                        onClick={() => {
                          haptic("firm");
                          live.restartVideo();
                        }}
                        title="Restart video"
                        aria-label="Restart video"
                        className={`${CIRCLE} absolute right-0 top-0 w-[47%] border border-foreground active:bg-foreground/15`}
                      >
                        <RotateCcw className="h-7 w-7" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          haptic("firm");
                          live.setVideoPlaying(!playing);
                        }}
                        title={playing ? "Pause video" : "Play video"}
                        aria-label={playing ? "Pause video" : "Play video"}
                        className={`${CIRCLE} absolute bottom-[3%] left-[5%] w-[47%] border border-foreground active:bg-foreground/15`}
                      >
                        {playing ? <Pause className="h-7 w-7" /> : <Play className="h-7 w-7" />}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={onEdit}
                      disabled={!browsedSet}
                      title="Edit"
                      aria-label="Edit"
                      className={`${CIRCLE} w-[var(--d)] border border-foreground active:bg-foreground/15 disabled:opacity-30`}
                    >
                      <Pencil className="h-9 w-9" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      haptic("firm");
                      live.toggleBlackout();
                    }}
                    className={`${CIRCLE} mono w-[var(--d)] text-sm uppercase tracking-wider ${
                      live.blackout
                        ? "bg-[var(--brand-red)] text-[var(--brand-white)]"
                        : "bg-foreground text-background active:opacity-80"
                    }`}
                    aria-pressed={live.blackout}
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={!prev}
                    onClick={() => go(prev)}
                    className={`${CIRCLE} w-[var(--d)] bg-foreground text-background active:opacity-80 disabled:opacity-30`}
                    aria-label="Previous slide"
                    title="Previous slide"
                  >
                    <ChevronLeft className="h-10 w-10" />
                  </button>
                  <button
                    type="button"
                    disabled={!next}
                    onClick={() => go(next)}
                    className={`${CIRCLE} w-[var(--d)] bg-foreground text-background active:opacity-80 disabled:opacity-30`}
                    aria-label="Next slide"
                    title="Next slide"
                  >
                    <ChevronRight className="h-10 w-10" />
                  </button>
                </div>
              </div>
            </div>
          )}
          {/* Controls (a remote) and Settings (a gear) in the bottom bar's
              place, as icons like the app's own tabs, with the band's toggle
              between them: on, the band view takes the controls' place. */}
          <nav className="flex shrink-0 border-t border-foreground/15 bg-background px-1.5 pb-[env(safe-area-inset-bottom)]">
            <TabButton
              tab={shownTab}
              v="controls"
              label="Controls"
              Icon={RemoteIcon}
              onPick={setTab}
            />
            {slug && <BandToggle showing={onBand} onShow={() => setTab("band")} />}
            <TabButton
              tab={shownTab}
              v="settings"
              label="Settings"
              Icon={Settings}
              onPick={setTab}
            />
          </nav>
        </>
      )}
      {browsedSet && browsedSlide && (
        <QuickEdit
          open={quickEdit}
          onOpenChange={setQuickEdit}
          set={browsedSet}
          slideId={browsedSlide.id}
          onEditSet={() => {
            setQuickEdit(false);
            openSetEditor();
          }}
        />
      )}
    </div>
  );
}

/** One of the remote's tabs in its bottom bar, an icon like the app's own. */
function TabButton({
  tab,
  v,
  label,
  Icon,
  onPick,
}: {
  tab: RemoteTab;
  v: RemoteTab;
  label: string;
  Icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  onPick: (v: RemoteTab) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        if (tab !== v) haptic("tap");
        onPick(v);
      }}
      aria-label={label}
      title={label}
      aria-pressed={tab === v}
      className={`flex h-[54px] flex-1 items-center justify-center transition-colors ${
        tab === v ? "text-foreground" : "text-foreground/50"
      }`}
    >
      <Icon className="h-[23px] w-[23px]" strokeWidth={1.5} />
    </button>
  );
}

/**
 * Quick edit (the (edit) circle): the browsed slide's words, chords kept
 * (re-anchored as on desktop's Fast Edit), saved on Save. Edit set opens
 * the whole set in the set editor, coming back to Present.
 */
function QuickEdit({
  open,
  onOpenChange,
  set,
  slideId,
  onEditSet,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  set: PhytoSet;
  slideId: string;
  onEditSet: () => void;
}) {
  const updateSlide = useLibrary((s) => s.updateSlide);
  const slide = set.slides.find((x) => x.id === slideId);
  const [draft, setDraft] = useState("");
  // Fill the box when it opens (never while it closes).
  useEffect(() => {
    if (open && slide) setDraft((slide.lines ?? []).map(stripChordsRaw).join("\n"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const save = () => {
    if (!slide) return;
    const merged = reapplyChords((slide.lines ?? []).join("\n"), draft);
    updateSlide(set.id, slide.id, editedLangLines(slide, merged.split("\n")));
    onOpenChange(false);
  };
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="gap-0 rounded-3xl p-8">
        <AlertDialogTitle className="sr-only">Quick edit</AlertDialogTitle>
        <AlertDialogDescription className="sr-only">
          Edit the words on this slide.
        </AlertDialogDescription>
        <textarea
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={6}
          className="mono w-full resize-none rounded-2xl border border-foreground bg-background p-3 text-base leading-snug outline-none"
        />
        <div className="mt-8 flex gap-3">
          <button
            type="button"
            onClick={save}
            className="mono uppercase flex-1 rounded-full bg-foreground py-2 text-sm text-background"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="mono uppercase flex-1 rounded-full border border-foreground py-2 text-sm"
          >
            Cancel
          </button>
        </div>
        <button
          type="button"
          onClick={onEditSet}
          className="mono uppercase mt-3 w-full rounded-full border border-foreground py-2 text-sm"
        >
          Edit set
        </button>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The remote's Settings tab: everything for the set in view (the one browsed
 * to, which may not be live yet) at once, laid out as in his mock-ups. Each
 * changes the setting itself, as on desktop, and reaches the screen on the
 * next slide or a tap on the live one.
 */
function RemoteSettings({ set, slug }: { set: PhytoSet | undefined; slug?: string }) {
  const fadeMs = useLibrary((s) => s.fadeMs);
  const setFadeMs = useLibrary((s) => s.setFadeMs);
  const kind = set?.kind;
  const isSong = kind === "song";
  const isScripture = kind === "scripture" || kind === "message";
  const langs = set ? songLangs(set) : [];
  const LABEL = "mono text-[10px] uppercase tracking-wider";

  // The template and Background controls are shared with phone Settings
  // (PhoneSlideControls); fade time, auto advance, languages and loop are
  // the remote's own.
  return (
    <div className="space-y-6 px-[5%] pt-5">
      {/* Each setting on its own row. */}
      <div className="flex items-center justify-between gap-4">
        <span className={LABEL}>Fade time</span>
        <div className="flex items-center gap-1">
          <NumberStepper
            value={fadeMs / 1000}
            onChange={(v) => setFadeMs(Math.round(v * 1000))}
            min={0}
            max={5}
            step={0.1}
            format={(n) => n.toFixed(1)}
            boxClassName="w-9"
            decrementLabel="Shorter slide fade"
            incrementLabel="Longer slide fade"
          />
          <span className="text-xs text-muted-foreground">s</span>
        </div>
      </div>
      {slug && <BandControls slug={slug} />}
      {kind === "media" && set && (
        <div className="flex items-center justify-between gap-4">
          <span className={LABEL}>Auto advance</span>
          <AutoAdvanceStepper setId={set.id} />
        </div>
      )}
      {(isSong || isScripture) && <PhoneTemplateControls kind={isSong ? "song" : "scripture"} />}

      {set && langs.length > 0 && (
        <div>
          <div className={`${LABEL} mb-2`}>Languages</div>
          <SongLanguageBar set={set} orientation="horizontal" />
        </div>
      )}

      {kind === "media" && set && (
        <div className="space-y-3">
          <LoopSwitches setId={set.id} />
        </div>
      )}

      <PhoneBackgroundControls />
    </div>
  );
}

/** Quicknav: the gathering's sets as a scrolling row of tabs (the /g live
 *  link's), the one in view marked by a thick bar above its name. */
function SetTabs({
  setIds,
  sets,
  activeSlot,
  onPick,
  onReset,
  resetDim,
}: {
  setIds: string[];
  sets: Record<string, PhytoSet>;
  activeSlot: number;
  onPick: (slot: number) => void;
  onReset: () => void;
  resetDim: boolean;
}) {
  const barRef = useRef<HTMLDivElement | null>(null);
  // The set in view is centred where possible, as on the /g link.
  useEffect(() => {
    const bar = barRef.current;
    const el = bar?.children[activeSlot] as HTMLElement | undefined;
    if (!bar || !el) return;
    bar.scrollTo({
      left: centeredTabScroll(el.offsetLeft, el.offsetWidth, bar.clientWidth, bar.scrollWidth),
      behavior: "smooth",
    });
  }, [activeSlot]);
  return (
    // (reset) stays put on the left, like the /g link's menu button; the
    // sets scroll beside it.
    <div className="mt-2 flex shrink-0 items-stretch border-b border-foreground/20">
      <button
        type="button"
        onClick={onReset}
        title="Back to current slide"
        aria-label="Back to current slide"
        className={`flex shrink-0 items-center px-4 transition-opacity ${resetDim ? "opacity-30" : ""}`}
      >
        <RotateCcw className="h-[18px] w-[18px]" />
      </button>
      <div
        ref={barRef}
        className="relative flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]"
      >
        {setIds.map((id, slot) => {
          const d = sets[id];
          const empty = !d || d.slides.length === 0;
          return (
            <button
              key={`${id}#${slot}`}
              type="button"
              disabled={empty}
              onClick={() => onPick(slot)}
              aria-current={slot === activeSlot ? "true" : undefined}
              className={`shrink-0 whitespace-nowrap border-t-[3px] px-4 pb-3 pt-2.5 text-sm transition-colors disabled:opacity-40 ${
                slot === activeSlot
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground"
              }`}
            >
              {d?.name ?? "(missing)"}
            </button>
          );
        })}
      </div>
    </div>
  );
}
