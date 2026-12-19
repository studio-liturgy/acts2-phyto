import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Controls } from "../PhonePresent";
import { sectionOptions } from "@/lib/arrangements";
import { useRemote } from "@/lib/remote-client";
import { gatheringRun, runIndex, type RunPos } from "@/lib/remote-run";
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
const show = (
  sets: Record<string, PhytoSet>,
  {
    slug,
    go = () => {},
    arranged = {},
  }: { slug?: string; go?: (p: RunPos | null) => void; arranged?: Record<string, string[]> } = {},
) => {
  act(() => useLibrary.setState({ sets }));
  const run = gatheringRun(["a", "b"], sets, arranged);
  const liveAt = runIndex(run, useLive.getState());
  act(() =>
    root.render(
      <Controls
        gatheringId="g1"
        setIds={["a", "b"]}
        run={run}
        liveAt={liveAt}
        go={go}
        arranged={arranged}
        hidden={{}}
        slug={slug}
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

describe("phone remote: the band toggle", () => {
  const setBand = vi.fn();
  const band = (on: boolean, n = 0) => act(() => useRemote.setState({ band: { on, n } }));
  const toggle = () => host.querySelector('nav [role="switch"][aria-label="Band"]') as HTMLElement;
  // A followed slide's words (the chords sit among them).
  const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ");
  const followed = () => words(host.querySelector('[role="button"][aria-current="true"]'));
  // The off dialog sits outside the remote.
  const button = (name: string) =>
    Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent === name)!;
  const original = useRemote.getState().setBand;
  beforeEach(() => {
    setBand.mockReset();
    useRemote.setState({ online: true, band: { on: false, n: 0 }, setBand });
  });
  afterEach(() => useRemote.setState({ setBand: original, online: false }));

  it("turns the band on, and the band view takes the controls' place under the same slide row", () => {
    live("b", "b1");
    show({ a: grace, b: reasons }, { slug: "my-church" });
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(host.querySelector('[aria-label="Edit"]')).not.toBeNull();

    tap(toggle());
    expect(setBand).toHaveBeenCalledWith(true);
    band(true, 3);
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(toggle().textContent).toContain("3");
    // The slide row is as it was; the controls give way to the band view,
    // following the live slide, with its own Previous, Clear and Next.
    expect(row().children).toHaveLength(4);
    expect(host.querySelector('[aria-label="Edit"]')).toBeNull();
    expect(followed()).toContain("Bless the Lord");
    for (const label of ["Previous slide", "Next slide"]) {
      expect(host.querySelector(`[aria-label="${label}"]`)).not.toBeNull();
    }
    expect(button("Clear")).toBeDefined();

    live("b", "b2");
    show({ a: grace, b: reasons }, { slug: "my-church" });
    expect(followed()).toContain("O my soul");
  });

  it("shows the band view when the band was turned on elsewhere, and goes when it's off", () => {
    live("a", "a1");
    band(true, 1);
    show({ a: grace, b: reasons }, { slug: "my-church" });
    expect(followed()).toContain("Amazing grace");
    band(false);
    expect(followed()).toBeUndefined();
    expect(host.querySelector('[aria-label="Edit"]')).not.toBeNull();
  });

  it("goes back to the controls and returns to the band view, the band staying on", () => {
    live("b", "b1");
    band(true, 2);
    show({ a: grace, b: reasons }, { slug: "my-church" });
    expect(followed()).toContain("Bless the Lord");

    tap(host.querySelector('nav [aria-label="Controls"]')!);
    expect(host.querySelector('[aria-label="Edit"]')).not.toBeNull();
    expect(followed()).toBeUndefined();
    expect(toggle().getAttribute("aria-checked")).toBe("true");

    // From the controls, or from Settings, the guitar shows the band view
    // again without asking anything.
    tap(toggle());
    expect(followed()).toContain("Bless the Lord");
    tap(host.querySelector('nav [aria-label="Settings"]')!);
    expect(followed()).toBeUndefined();
    tap(toggle());
    expect(followed()).toContain("Bless the Lord");
    expect(setBand).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("Turn the band off?");
  });

  it("plays and pauses a live video from the band view, in Clear's place", () => {
    const film = {
      id: "b",
      name: "Film",
      kind: "media",
      createdAt: 0,
      updatedAt: 0,
      slides: [{ id: "f1", kind: "video", videoSource: "file", videoUrl: "https://x.test/v.mp4" }],
    } as PhytoSet;
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    live("b", "f1");
    band(true);
    show({ a: grace, b: film }, { slug: "my-church" });
    expect(host.textContent).not.toContain("Clear");
    tap(host.querySelector('[aria-label="Play video"]')!);
    expect(useLive.getState().videoCmd?.action).toBe("play");
    tap(host.querySelector('[aria-label="Pause video"]')!);
    expect(useLive.getState().videoCmd?.action).toBe("pause");

    live("a", "a1");
    expect(button("Clear")).toBeDefined();
  });

  it("asks before turning the band off", () => {
    band(true, 2);
    show({ a: grace, b: reasons }, { slug: "my-church" });
    tap(toggle());
    expect(setBand).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Turn the band off?");
    tap(button("Cancel"));
    expect(setBand).not.toHaveBeenCalled();
    tap(toggle());
    tap(button("Turn off"));
    expect(setBand).toHaveBeenCalledWith(false);
  });

  it("isn't there without a room to turn on", () => {
    show({ a: grace, b: reasons });
    expect(toggle()).toBeNull();
  });

  it("a tapped slide goes live, the right time through an arranged song", () => {
    const chorus = {
      ...grace,
      slides: grace.slides.map((x, i) => ({ ...x, section: i ? "Chorus" : "Verse" })),
    };
    const [verse, refrain] = sectionOptions(chorus.slides).map((o) => o.key);
    const go = vi.fn();
    live("b", "b1");
    band(true);
    show(
      { a: chorus, b: reasons },
      { slug: "my-church", go, arranged: { a: [verse, refrain, refrain] } },
    );
    // Open Amazing Grace in the band view: the slide row glides there too.
    scrolls.length = 0;
    tap(button("Amazing Grace"));
    expect(rowScrolls().at(-1)).toMatchObject({ left: 0, behavior: "smooth" });

    const blocks = Array.from(host.querySelectorAll('[role="button"]')).filter((b) =>
      words(b)?.includes("How sweet the sound"),
    );
    expect(blocks).toHaveLength(2);
    tap(blocks[1]);
    expect(go).toHaveBeenLastCalledWith(
      expect.objectContaining({ setId: "a", slideId: "a2", occ: 1 }),
    );
  });

  it("its own Previous and Next move the slides", () => {
    const go = vi.fn();
    live("b", "b1");
    band(true);
    show({ a: grace, b: reasons }, { slug: "my-church", go });
    tap(host.querySelector('[aria-label="Next slide"]')!);
    expect(go).toHaveBeenLastCalledWith(expect.objectContaining({ slideId: "b2" }));
    tap(host.querySelector('[aria-label="Previous slide"]')!);
    expect(go).toHaveBeenLastCalledWith(expect.objectContaining({ slideId: "a2" }));
  });
});
