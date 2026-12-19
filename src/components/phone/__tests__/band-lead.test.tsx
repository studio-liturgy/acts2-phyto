import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Deck } from "../PhonePresent";
import { useRemote } from "@/lib/remote-client";
import { useGatheringSections, useLibrary, useLive } from "@/lib/store";
import { useVideoTime } from "@/lib/video-time";
import type { Gathering, Set as PhytoSet } from "@/lib/types";

// Present's Band circle: leading the band from this phone with no screen.
// The band view alone, driving the slides; a video plays here with its sound.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = { createdAt: 0, updatedAt: 0 };
const song: PhytoSet = {
  ...base,
  id: "s",
  name: "Amazing Grace",
  kind: "song",
  chords: { key: "G", display: "letters" },
  slides: [
    { id: "s1", kind: "lyric", lines: ["(G)Amazing grace"] },
    { id: "s2", kind: "lyric", lines: ["(C)How sweet the sound"] },
  ],
};
const film: PhytoSet = {
  ...base,
  id: "f",
  name: "Film",
  kind: "media",
  slides: [{ id: "f1", kind: "video", videoSource: "file", videoUrl: "https://x.test/v.mp4" }],
};
const gathering = { id: "g1", name: "Sunday", setIds: ["s", "f"], ...base } as unknown as Gathering;

let host: HTMLDivElement;
let root: Root;
const setBand = vi.fn();
const original = useRemote.getState().setBand;
const show = () => act(() => root.render(<Deck gatheringId="g1" slug="my-church" lead />));
const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ");
const followed = () => words(host.querySelector('[role="button"][aria-current="true"]'));
const tap = (el: Element) => act(() => (el as HTMLElement).click());

beforeEach(() => {
  Element.prototype.scrollTo = (() => {}) as typeof Element.prototype.scrollTo;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  setBand.mockReset();
  useLibrary.setState({ sets: { s: song, f: film }, gatherings: { g1: gathering } });
  useGatheringSections.setState({ loaded: { g1: true } });
  useRemote.setState({ online: true, band: { on: true, n: 4 }, setBand, reconnecting: false });
  useLive.getState().setLive({ setId: null, slideId: null, blackout: false, clear: false });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useRemote.setState({ setBand: original, online: false, band: { on: false, n: 0 } });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("leading the band with no screen", () => {
  it("shows the band view alone: no slide row, nothing to clear, the count and the link", () => {
    show();
    expect(host.querySelector(".snap-x")).toBeNull();
    expect(host.textContent).not.toContain("Clear");
    expect(host.querySelector('[role="status"]')?.textContent).toBe("4 connected");
    expect(host.querySelector('[aria-label="Copy band link"]')).not.toBeNull();
  });

  it("Next starts the gathering, and drives it from there", () => {
    show();
    expect(followed()).toBeUndefined();
    tap(host.querySelector('[aria-label="Next slide"]')!);
    expect(useLive.getState().slideId).toBe("s1");
    expect(followed()).toContain("Amazing grace");
    tap(host.querySelector('[aria-label="Next slide"]')!);
    expect(useLive.getState().slideId).toBe("s2");
    tap(host.querySelector('[aria-label="Previous slide"]')!);
    expect(useLive.getState().slideId).toBe("s1");
  });

  it("plays a video here, with its sound, and tells the band where it is", () => {
    useLive.getState().go("f", "f1");
    show();
    tap(host.querySelector('[aria-label="Play video"]')!);
    expect(useLive.getState().videoCmd?.action).toBe("play");
    const video = host.querySelector('[aria-current="true"] video') as HTMLVideoElement;
    expect(video.muted).toBe(false);
    Object.defineProperty(video, "currentTime", { value: 9, configurable: true });
    Object.defineProperty(video, "duration", { value: 60, configurable: true });
    act(() => video.dispatchEvent(new Event("timeupdate")));
    expect(useVideoTime.getState()).toMatchObject({ slideId: "f1", current: 9, duration: 60 });
    act(() => video.dispatchEvent(new Event("ended")));
    expect(useLive.getState().videoEnded).toBe(true);
  });

  it("turned off elsewhere, it says so and turns back on", () => {
    useRemote.setState({ band: { on: false, n: 0 } });
    show();
    tap(
      Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Turn on"))!,
    );
    expect(setBand).toHaveBeenCalledWith(true);
  });
});

// The pedal on a video slide, the way the desktop presenter treats Space and
// the arrows (lib/pedal.ts): the first press plays it; a press while it
// plays, or once it has ended, moves on; Space while it plays pauses it.
describe("the pedal on a video slide", () => {
  const filmFirst = {
    id: "g2",
    name: "Film night",
    setIds: ["f", "s"],
    ...base,
  } as unknown as Gathering;
  const press = (key: string) =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  const video = () => host.querySelector('[aria-current="true"] video') as HTMLVideoElement;
  beforeEach(() => {
    useLibrary.setState({ gatherings: { g1: gathering, g2: filmFirst } });
    useGatheringSections.setState({ loaded: { g1: true, g2: true } });
    useLive.getState().go("f", "f1");
  });

  it("leading the band: plays it here with its sound, then moves on once it ends", () => {
    act(() => root.render(<Deck gatheringId="g2" slug="my-church" lead />));
    press("ArrowRight");
    expect(useLive.getState()).toMatchObject({ slideId: "f1", videoEnded: false });
    expect(useLive.getState().videoCmd?.action).toBe("play");
    expect(video().muted).toBe(false);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    expect(host.querySelector('[aria-label="Pause video"]')).not.toBeNull();

    // This phone's own copy ending is what lets the pedal move on.
    act(() => video().dispatchEvent(new Event("ended")));
    expect(host.querySelector('[aria-label="Play video"]')).not.toBeNull();
    press("ArrowRight");
    expect(useLive.getState().slideId).toBe("s1");
  });

  it("leading the band: Space pauses it while it plays; Next moves on mid-video", () => {
    act(() => root.render(<Deck gatheringId="g2" slug="my-church" lead />));
    press(" ");
    expect(useLive.getState().videoCmd?.action).toBe("play");
    press(" ");
    expect(useLive.getState().videoCmd?.action).toBe("pause");
    expect(useLive.getState().slideId).toBe("f1");
    press(" ");
    press("PageDown");
    expect(useLive.getState().slideId).toBe("s1");
    // Previous always steps back, video or not.
    press("ArrowLeft");
    expect(useLive.getState().slideId).toBe("f1");
  });

  it("the phone remote's band view: plays it on the screen, muted here, on once the screen's copy ends", () => {
    act(() => root.render(<Deck gatheringId="g2" slug="my-church" />));
    // The band is on (beforeEach), so the band view shows.
    expect(host.querySelector('[aria-label="Play video"]')).not.toBeNull();
    press("ArrowRight");
    expect(useLive.getState().videoCmd?.action).toBe("play");
    expect(video().muted).toBe(true);
    expect(useLive.getState().slideId).toBe("f1");
    // The screen reports the end through the room (remote-client "ended").
    act(() => useLive.getState().videoFinished());
    press("ArrowRight");
    expect(useLive.getState().slideId).toBe("s1");
  });
});
