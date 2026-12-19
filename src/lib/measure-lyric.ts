import { stripInlineFormat } from "./inline-format";
import { serifBaseStack } from "./langs";
import { stageSize } from "./slide-fit";
import type { SetTemplate } from "./types";

/** SlideView's side padding on the stage (px-24, both sides). */
const STAGE_PAD_X = 192;
/** A little short of the edge: the screen's device may draw a font slightly
 *  wider than this one does. */
const SAFE = 0.98;

/**
 * Run `fn` with a ruler for song lines: how wide text is as SlideView draws a
 * lyric (the same classes, size, font and case, on the same fixed stage), and
 * the widest a line can be before it wraps. Measured with a real element, so
 * letter spacing and the loaded font count. Keep the styles here in step with
 * SlideView's lyric lines.
 */
export function withLyricRuler<T>(
  template: SetTemplate | undefined,
  aspect: string | undefined,
  fn: (width: (text: string) => number, max: number) => T,
): T {
  const el = document.createElement("div");
  el.className = "font-medium leading-snug";
  el.setAttribute("aria-hidden", "true");
  Object.assign(el.style, {
    position: "absolute",
    left: "0",
    top: "0",
    visibility: "hidden",
    pointerEvents: "none",
    width: "max-content",
    whiteSpace: "pre",
    fontSize: `${3.75 * (template?.fontScale ?? 1)}rem`,
    fontFamily: (template?.fontFamily && serifBaseStack(template.fontFamily)) || "",
    textTransform: template?.textCase === "upper" ? "uppercase" : "",
  });
  document.body.appendChild(el);
  const seen = new Map<string, number>();
  const width = (text: string) => {
    let w = seen.get(text);
    if (w === undefined) {
      el.textContent = stripInlineFormat(text);
      w = el.getBoundingClientRect().width;
      seen.set(text, w);
    }
    return w;
  };
  try {
    return fn(width, (stageSize(aspect).w - STAGE_PAD_X) * SAFE);
  } finally {
    el.remove();
  }
}
