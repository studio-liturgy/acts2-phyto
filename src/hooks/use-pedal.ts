import { useEffect, useRef } from "react";
import { pedalStep, type PedalStep } from "@/lib/pedal";

/**
 * Listen for a foot pedal or page turner (see lib/pedal.ts) while `enabled`,
 * calling `onStep` with 1 for Next and -1 for Previous. The latest `onStep`
 * is always used, so callers can pass an inline function without re-binding
 * the listener on every render.
 */
export function usePedal(onStep: (step: PedalStep) => void, enabled = true): void {
  const latest = useRef(onStep);
  latest.current = onStep;

  useEffect(() => {
    if (!enabled) return;
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const step = pedalStep(e);
      if (step === null) return;
      // Space and the arrows would otherwise scroll the page as well.
      e.preventDefault();
      latest.current(step);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [enabled]);
}
