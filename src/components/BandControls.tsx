import { CopyLinkButton } from "@/components/CopyLinkButton";
import { Switch } from "@/components/ui/switch";
import { useRemote } from "@/lib/remote-client";
import { bandLinkUrl } from "@/lib/remote-protocol";

/**
 * The band switch, how many band devices are connected, and while it's on the
 * band link for the musicians. One switch for the room: the phone remote and
 * the desktop presenter both show it as it stands, whoever turned it.
 *
 * Placeholder: the design and wording are still to come, and the toggles in
 * each mode and the Go live dialog's own tabs replace where it sits now.
 */
export function BandControls({ slug }: { slug: string }) {
  const band = useRemote((s) => s.band);
  const online = useRemote((s) => s.online);
  const url = typeof window !== "undefined" ? bandLinkUrl(window.location.origin, slug) : "";
  const canShare = typeof navigator !== "undefined" && !!navigator.share;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <span className="mono text-[10px] uppercase tracking-wider">Band</span>
        <div className="flex items-center gap-3">
          {band.on && (
            <span role="status" className="mono text-[10px] uppercase tracking-wider">
              {band.n} connected
            </span>
          )}
          <Switch
            checked={band.on}
            disabled={!online}
            onCheckedChange={(on) => useRemote.getState().setBand(on)}
            aria-label="Band"
          />
        </div>
      </div>
      {band.on && (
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
