// Foot pedals and page turners: hands-free Next / Previous while playing.
//
// Bluetooth page-turning pedals (PageFlip, AirTurn, iRig BlueTurn and the
// like) pair as an ordinary keyboard and send one of three key pairs,
// depending on the mode they're switched to: Page Down / Page Up, Down / Up
// arrow, or Right / Left arrow. A presentation clicker sends the same, or
// Space. Reading every pair means a pedal works whichever mode it's in, with
// no setup and no special support.

/** One step forward (1) or back (-1) through the slides. */
export type PedalStep = 1 | -1;

const NEXT_KEYS = new Set(["PageDown", "ArrowDown", "ArrowRight", " ", "Spacebar"]);
const PREV_KEYS = new Set(["PageUp", "ArrowUp", "ArrowLeft"]);

/** The parts of a keyboard event this reads, so it can be tested without a DOM. */
export interface PedalKey {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  /** A held key repeats: a pedal held down shouldn't race through a song. */
  repeat?: boolean;
  target?: EventTarget | null;
}

/** Whether the key landed somewhere the person is typing (a text box, or an
 *  editable area), where arrows and Space must keep their usual meaning. */
export function isTypingTarget(target: EventTarget | null | undefined): boolean {
  const el = target as HTMLElement | null | undefined;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    // A checkbox or button-like input doesn't take arrow keys or Space as text.
    const type = ((el as HTMLInputElement).type ?? "text").toLowerCase();
    return !["button", "checkbox", "radio", "range", "reset", "submit"].includes(type);
  }
  return el.isContentEditable === true;
}

/**
 * The step a key press asks for, or null when it isn't a pedal key, or it
 * should be left alone (typing, a shortcut with a modifier, a held key).
 */
export function pedalStep(e: PedalKey): PedalStep | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.repeat) return null;
  if (isTypingTarget(e.target)) return null;
  if (NEXT_KEYS.has(e.key)) return 1;
  if (PREV_KEYS.has(e.key)) return -1;
  return null;
}
