import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Controls } from "../PhonePresent";
import { gatheringRun, runIndex } from "@/lib/remote-run";
import { useLibrary, useLive } from "@/lib/store";
import type { Set as PhytoSet } from "@/lib/types";

// The phone remote's slide row and song tabs, on a gathering of two songs
// with the second one live: browsing back to the first must stay there.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const song = (id: string, name: string, lines: string[]): PhytoSet => ({
  id,
  name,
  kind: "song",
  createdAt: 0,
  updatedAt: 0,
  chords: { key: "G", display: "letters" },
  slides: lines.map((l, i) => ({ id: `${id}${i + 1}`, kind: "lyric", lines: [l] })),
});
const grace = song("a", "Amazing Grace", ["(G)Amazing grace", "(C)How sweet the sound"]);
const graceLonger = song("a", "Amazing Grace", [
  "(G)Amazing grace",
  "(C)How sweet the sound",
  "(D)That saved a wretch",
]);
const reasons = song("b", "10,000 Reasons", ["(G)Bless the Lord", "(D)O my soul"]);

// jsdom lays nothing out: every slide is 100px wide, side by side, in a row
// 100px wide, so the row's scroll position names the slide in its middle.
const scrolls: { el: Element; left: number; behavior?: string }[] = [];
beforeEach(() => {
  scrolls.length = 0;
  Element.prototype.scrollTo = function (this: Element, opts?: ScrollToOptions | number) {
    if (typeof opts !== "object") return;
    if (opts.left !== undefined) {
      (this as unknown as { _left: number })._left = opts.left;
      scrolls.push({ el: this, left: opts.left, behavior: opts.behavior });
    }
  } as typeof Element.prototype.scrollTo;
  const at = (el: HTMLElement) =>
    el.parentElement ? Array.from(el.parentElement.children).indexOf(el) : 0;
  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, get: () => 100 },
    clientWidth: { configurable: true, get: () => 100 },
    scrollLeft: {
      configurable: true,
      get() {
        return (this as { _left?: number })._left ?? 0;
      },
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
    configurable: true,
    get() {
      return at(this as HTMLElement) * 100;
    },
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
});

let host: HTMLDivElement;
let root: Root;
const live = (setId: string, slideId: string) =>
  act(() => useLive.setState({ setId, slideId, slideOcc: 0 }));
const show = (sets: Record<string, PhytoSet>) => {
  act(() => useLibrary.setState({ sets }));
  const run = gatheringRun(["a", "b"], sets);
  const liveAt = runIndex(run, useLive.getState());
  act(() =>
    root.render(
      <Controls
        setIds={["a", "b"]}
        run={run}
        liveAt={liveAt}
        go={() => {}}
        arranged={{}}
        hidden={{}}
      />,
    ),
  );
};
const row = () => host.querySelector(".snap-x") as HTMLElement;
const rowScrolls = () => scrolls.filter((s) => s.el === row());
const songTab = (name: string) =>
  Array.from(host.querySelectorAll("button")).find((b) => b.textContent === name)!;
const current = () => host.querySelector('button[aria-current="true"]')?.textContent;
const tap = (el: Element) => act(() => (el as HTMLElement).click());
const settle = () => act(() => vi.advanceTimersByTime(1000));

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("phone remote: browsing while a later song is live", () => {
  it("stays on the earlier song when that song is edited", () => {
    live("b", "b2");
    show({ a: grace, b: reasons });
    settle();
    expect(current()).toBe("10,000 Reasons");

    // Look back at Amazing Grace: the row glides to its first slide.
    tap(songTab("Amazing Grace"));
    act(() => row().dispatchEvent(new Event("scroll")));
    settle();
    expect(current()).toBe("Amazing Grace");

    // Amazing Grace gains a slide (a quick edit): the live slide is the same
    // one, now a place later in the run. The row must not glide back to it.
    scrolls.length = 0;
    show({ a: graceLonger, b: reasons });
    settle();
    expect(rowScrolls().filter((s) => s.behavior === "smooth")).toEqual([]);
    expect(row().scrollLeft).toBe(0);
    expect(current()).toBe("Amazing Grace");
  });

  it("still follows a new live slide", () => {
    live("b", "b1");
    show({ a: grace, b: reasons });
    tap(songTab("Amazing Grace"));
    settle();
    live("b", "b2");
    show({ a: grace, b: reasons });
    settle();
    expect(rowScrolls().at(-1)).toMatchObject({ left: 300, behavior: "smooth" });
  });
});

describe("phone remote: the Chords tab", () => {
  // The chart alone (the hidden slide row has the words too).
  const chart = () =>
    (host.querySelector(".overscroll-contain")?.textContent ?? "").replace(/\s+/g, " ");

  it("shows the song tab tapped there, until the live slide moves", () => {
    live("b", "b1");
    show({ a: grace, b: reasons });
    tap(host.querySelector('button[aria-label="Chords"]')!);
    expect(chart()).toContain("Bless the Lord");

    tap(songTab("Amazing Grace"));
    settle();
    expect(current()).toBe("Amazing Grace");
    expect(chart()).toContain("sweet");
    expect(chart()).not.toContain("Bless the Lord");

    // (reset) goes back to the live song.
    tap(host.querySelector('button[aria-label="Back to current slide"]')!);
    expect(current()).toBe("10,000 Reasons");
    expect(chart()).toContain("Bless the Lord");

    // A new live slide does too.
    tap(songTab("Amazing Grace"));
    live("b", "b2");
    show({ a: grace, b: reasons });
    expect(current()).toBe("10,000 Reasons");
    expect(chart()).toContain("O my soul");
  });
});
