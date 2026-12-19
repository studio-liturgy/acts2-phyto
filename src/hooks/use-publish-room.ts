import { useEffect } from "react";
import { useRemote } from "@/lib/remote-client";
import { PHONE_UI } from "@/lib/phone-layout";

/**
 * The desktop presenter's side of the room: while the gathering it shows is
 * live, join the share link's room, so the band (and any screen link) follows
 * this computer the way it follows a phone remote, and this computer follows
 * the phone. The connection outlives the page, as the remote's does: going
 * back to the editor mid-service doesn't cut the band off. It leaves once the
 * session ends (lib/remote-client.ts).
 */
export function usePublishRoom(gatheringId: string | null, live: boolean, slug: string): void {
  useEffect(() => {
    if (!PHONE_UI || !gatheringId || !live || !slug) return;
    useRemote.getState().joinAsPresenter(gatheringId, slug);
  }, [gatheringId, live, slug]);
}
