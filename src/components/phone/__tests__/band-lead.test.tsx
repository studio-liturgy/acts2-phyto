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
