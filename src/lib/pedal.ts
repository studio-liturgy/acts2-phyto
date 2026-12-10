// Foot pedals and page turners: hands-free Next / Previous while playing.
//
// Bluetooth page-turning pedals (PageFlip, AirTurn, iRig BlueTurn and the
// like) pair as an ordinary keyboard and send one of three key pairs,
// depending on the mode they're switched to: Page Down / Page Up, Down / Up
// arrow, or Right / Left arrow. A presentation clicker sends the same, or
// Space. Reading every pair means a pedal works whichever mode it's in, with
// no setup and no special support.
//
// The phone remote and the desktop presenter both read keys through here, so
// a pedal does the same thing whichever one drives the slides.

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

/** Whether the key landed inside an open dialog (Quick Edit, Go live and the
 *  like): the slides behind it stay put until it closes. */
export function isInDialog(target: EventTarget | null | undefined): boolean {
  const el = target as HTMLElement | null | undefined;
  if (!el || typeof el.closest !== "function") return false;
  return el.closest('[role="dialog"], [role="alertdialog"]') !== null;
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
  if (isTypingTarget(e.target) || isInDialog(e.target)) return null;
  if (NEXT_KEYS.has(e.key)) return 1;
  if (PREV_KEYS.has(e.key)) return -1;
  return null;
}

/** The live video slide, as a pedal press sees it; null when the live slide
 *  isn't a video. */
export type PedalVideo = "paused" | "playing" | "ended";

/** What a pedal press does: step through the slides, or play / pause the
 *  live video. */
export type PedalAction = { step: PedalStep } | { video: "play" | "pause" };

/** The live slide's video state for pedalAction: null unless it's a video. */
export function pedalVideo(
  slideKind: string | null | undefined,
  playing: boolean,
  ended: boolean,
): PedalVideo | null {
  if (slideKind !== "video") return null;
  if (ended) return "ended";
  return playing ? "playing" : "paused";
}

/**
 * What a key press does, the way the desktop presenter has always treated a
 * video slide: Next first plays the video; once it's playing (or has ended)
 * Next moves on, except Space while it plays, which pauses it. Previous
 * always steps back. Null when the key isn't a pedal key (see pedalStep).
 */
export function pedalAction(e: PedalKey, video: PedalVideo | null = null): PedalAction | null {
  const step = pedalStep(e);
  if (step === null) return null;
  if (step === 1 && video === "paused") return { video: "play" };
  if (step === 1 && video === "playing" && (e.key === " " || e.key === "Spacebar"))
    return { video: "pause" };
  return { step };
}
