import { useState } from "react";
import { Guitar } from "lucide-react";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { haptic } from "@/lib/haptics";
import { useRemote } from "@/lib/remote-client";
import { bandLinkUrl } from "@/lib/remote-protocol";

/**
 * The band switch with its label, and how many band devices are connected.
 * One switch for the room, wherever it's shown. Before the gathering is live
 * there's no room to turn on yet: with `onGoLive`, it offers to go live.
 */
export function BandSwitch({ onGoLive }: { onGoLive?: () => void }) {
  const band = useRemote((s) => s.band);
  const online = useRemote((s) => s.online);
  return (
    <div className="flex shrink-0 items-center gap-3">
      {band.on && (
        <span role="status" className="mono text-[10px] uppercase tracking-wider">
          {band.n} connected
        </span>
      )}
      <Switch
        checked={band.on}
        disabled={!online && !onGoLive}
        onCheckedChange={(on) => (onGoLive ? onGoLive() : useRemote.getState().setBand(on))}
        // A click leaves no focus behind: a pedal sending Space is for the
        // slides, and must never turn the band off mid-song.
        onPointerUp={(e) => e.currentTarget.blur()}
        aria-label="Band"
      />
    </div>
  );
}

/**
 * The band switch, how many band devices are connected, and while it's on the
 * band link for the musicians. One switch for the room: the phone remote and
 * the desktop presenter both show it as it stands, whoever turned it.
 *
 * Placeholder: the design and wording are still to come, and the toggles in
 * each mode and the Go live dialog's own tabs replace where it sits now.
 */
export function BandControls({ slug }: { slug: string }) {
  const on = useRemote((s) => s.band.on);
  const url = typeof window !== "undefined" ? bandLinkUrl(window.location.origin, slug) : "";
  const canShare = typeof navigator !== "undefined" && !!navigator.share;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <span className="mono text-[10px] uppercase tracking-wider">Band</span>
        <BandSwitch />
      </div>
      {on && (
        <>
          <div className="flex items-center justify-between gap-4">
            <span className="mono text-[10px] uppercase tracking-wider">Band link</span>
            <div className="flex items-center gap-2">
              <CopyLinkButton url={url} label="Copy band link" />
              {canShare && (
                <button
                  type="button"
                  onClick={() => navigator.share({ url }).catch(() => {})}
                  className="mono rounded-full border border-foreground px-3 py-1.5 text-[10px] uppercase tracking-wider active:bg-foreground/15"
                >
                  Share
                </button>
              )}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Musicians open this to follow the chords as you go, each in their own key.
          </p>
        </>
      )}
    </div>
  );
}

/**
 * The band as a toggle in a mode's own controls (the phone remote's bottom
 * bar). Off, a tap turns the band on and shows its view. On, a tap shows
 * the band view; tapped while it's showing, it asks to turn the band off,
 * since that disconnects every musician following, and it sits under the
 * thumb that reaches for Next. The same one switch for the room as
 * everywhere else.
 *
 * Placeholder: the icon, the look and the wording are still to come.
 */
export function BandToggle({ showing, onShow }: { showing: boolean; onShow: () => void }) {
  const band = useRemote((s) => s.band);
  const online = useRemote((s) => s.online);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={band.on}
        aria-label="Band"
        title="Band"
        disabled={!online}
        onClick={() => {
          haptic("tap");
          if (!band.on) useRemote.getState().setBand(true);
          else if (showing) {
            setAsking(true);
            return;
          }
          onShow();
        }}
        // A click leaves no focus behind: a pedal's Space is for the slides.
        onPointerUp={(e) => e.currentTarget.blur()}
        className={`relative flex h-[54px] flex-1 items-center justify-center transition-colors disabled:opacity-30 ${
          !band.on
            ? "text-foreground/50"
            : showing
              ? "text-[var(--brand-green)]"
              : "text-[var(--brand-green)]/60"
        }`}
      >
        <Guitar className="h-[23px] w-[23px]" strokeWidth={1.5} />
        {band.on && (
          <span
            role="status"
            aria-label={`${band.n} connected`}
            className="mono absolute left-1/2 top-2 ml-3 text-[10px] leading-none"
          >
            {band.n}
          </span>
        )}
      </button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent className="gap-0 rounded-3xl p-8">
          <AlertDialogTitle className="text-2xl font-normal leading-tight">
            Turn the band off?
          </AlertDialogTitle>
          <AlertDialogDescription className="mt-4 text-base text-foreground">
            Everyone following the band link is disconnected.
          </AlertDialogDescription>
          <div className="mt-8 flex gap-3">
            <button
              type="button"
              onClick={() => {
                setAsking(false);
                useRemote.getState().setBand(false);
              }}
              className="mono flex-1 rounded-full bg-foreground py-2 text-sm uppercase text-background"
            >
              Turn off
            </button>
            <button
              type="button"
              onClick={() => setAsking(false)}
              className="mono flex-1 rounded-full border border-foreground py-2 text-sm uppercase"
            >
              Cancel
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
