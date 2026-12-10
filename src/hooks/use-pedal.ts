import { useEffect, useRef } from "react";
import { pedalAction, type PedalAction, type PedalVideo } from "@/lib/pedal";

export interface UsePedalOptions {
  /** Listen only while true (default true). */
  enabled?: boolean;
  /** The live slide's video state at the moment of the press (see
   *  lib/pedal.ts pedalVideo); omit, or return null, when it isn't a video. */
  video?: () => PedalVideo | null;
}

/**
 * Listen for a foot pedal or page turner (see lib/pedal.ts) while enabled,
 * calling `onAction` with a step (1 Next, -1 Previous) or a video play /
 * pause. The latest `onAction` and `video` are always used, so callers can
 * pass inline functions without re-binding the listener on every render.
 */
export function usePedal(
  onAction: (action: PedalAction) => void,
  { enabled = true, video }: UsePedalOptions = {},
): void {
  const latest = useRef({ onAction, video });
  latest.current = { onAction, video };

  useEffect(() => {
    if (!enabled) return;
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = pedalAction(e, latest.current.video?.() ?? null);
      if (action === null) return;
      // Space and the arrows would otherwise scroll the page as well.
      e.preventDefault();
      latest.current.onAction(action);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [enabled]);
}
