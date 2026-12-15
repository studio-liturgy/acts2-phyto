import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createStore, type StoreApi } from "zustand/vanilla";
import { VideoLayer } from "@/components/SlideView";
import { PhoneViewer, type LiveVideo } from "@/components/PhoneViewer";
import type { PhoneSet } from "@/lib/phone-viewer";
import { useVideoClock, useVideoTime, type VideoClock } from "@/lib/video-time";

// Videos on the band's phones: muted, playing along with the one that has
// the sound, and every picture and video shown for real.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fileVideo = { id: "v", videoSource: "file" as const, videoUrl: "https://x.test/v.mp4" };
type Cmd = { action: "play" | "pause" | "restart" | "stop"; nonce: number };
const play = (nonce = 1): Cmd => ({ action: "play", nonce });

describe("a band phone's video", () => {
  let host: HTMLDivElement;
  let root: Root;
  let clock: StoreApi<VideoClock | null>;
  let played: number;
  const show = (el: ReactElement) => act(() => root.render(el));
  const video = () => host.querySelector("video")!;
  const setTime = (t: number) =>
    Object.defineProperty(video(), "currentTime", { value: t, writable: true, configurable: true });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    played = 0;
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      played++;
      Object.defineProperty(this, "paused", { value: false, configurable: true });
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    clock = createStore<VideoClock | null>(() => null);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const band = (cmd = play()) => (
    <VideoLayer slide={fileVideo} variant="stage" videoCmd={cmd} muted syncTo={clock} />
  );

  it("plays muted, with nothing to press, when the leader plays it", () => {
    show(band());
    expect(video().muted).toBe(true);
    expect(video().controls).toBe(false);
    expect(played).toBe(1);
  });

  it("jumps to where the one with the sound is, reckoning the time since it said", () => {
    show(band());
    setTime(0);
    act(() => clock.setState({ slideId: "v", current: 20, at: 9_000 }));
    expect(video().currentTime).toBeCloseTo(21);
  });

  it("leaves a small drift alone, so it doesn't stutter", () => {
    show(band());
    setTime(20.3);
    act(() => clock.setState({ slideId: "v", current: 20, at: 10_000 }));
    expect(video().currentTime).toBe(20.3);
  });

  it("ignores another slide's time, and holds a paused video where it was left", () => {
    show(band({ action: "pause", nonce: 2 }));
    setTime(0);
    act(() => clock.setState({ slideId: "other", current: 20, at: 9_000 }));
    expect(video().currentTime).toBe(0);
    act(() => clock.setState({ slideId: "v", current: 20, at: 5_000 }));
    expect(video().currentTime).toBe(20);
    expect(played).toBe(0);
  });

  it("catches up on joining partway: the last report counts at once", () => {
    clock.setState({ slideId: "v", current: 40, at: 10_000 });
    show(band());
    expect(video().currentTime).toBe(40);
  });

  it("keeps the screen's own player as it was", () => {
    show(<VideoLayer slide={fileVideo} variant="stage" videoCmd={play()} />);
    expect(video().muted).toBe(false);
    expect(video().controls).toBe(true);
  });

  it("mutes a YouTube video and hides its controls", () => {
    show(
      <VideoLayer
        slide={{ id: "y", videoSource: "youtube", youtubeId: "abcdefghijk" }}
        variant="stage"
        videoCmd={play()}
        muted
        syncTo={clock}
      />,
    );
    const src = host.querySelector("iframe")!.src;
    expect(src).toContain("mute=1");
    expect(src).toContain("controls=0");
  });
});

describe("the band viewer's media", () => {
  let host: HTMLDivElement;
  let root: Root;
  const show = (el: ReactElement) => act(() => root.render(el));
  const pictures = () => [...host.querySelectorAll("img")].map((i) => i.src.split("/").pop());
  const media: PhoneSet = {
    id: "m",
    title: "Media",
    type: "media",
    slides: [
      ...["a", "b", "c", "d"].map((n) => ({
        id: n,
        kind: "image",
        imageUrl: `https://x.test/${n}.jpg`,
      })),
      { id: "v", kind: "video", videoSource: "file", videoUrl: "https://x.test/v.mp4" },
    ],
  };
  const live = (slideId: string) => ({ setId: "m", slideId });
  let video: LiveVideo;

  beforeEach(() => {
    Element.prototype.scrollTo = (() => {}) as typeof Element.prototype.scrollTo;
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    video = { cmd: play(), clock: createStore<VideoClock | null>(() => null) };
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  it("shows every real picture and video further on, the browser loading them as they come near", () => {
    show(<PhoneViewer sets={[media]} live={live("a")} prefsScope="band" video={video} />);
    expect(pictures()).toEqual(["a.jpg", "b.jpg", "c.jpg", "d.jpg"]);
    expect(
      [...host.querySelectorAll("img")].every((i) => i.getAttribute("loading") === "lazy"),
    ).toBe(true);
    expect(host.querySelector("video")?.src).toContain("v.mp4#t=");
    expect(host.textContent).not.toMatch(/Picture|Video/);
  });

  it("shows them before anything is live, and in a message", () => {
    const message: PhoneSet = {
      id: "msg",
      title: "Message",
      type: "message",
      slides: [
        { id: "p", kind: "point", pointType: "statement", lines: ["God is love"] },
        { id: "i", kind: "image", imageUrl: "https://x.test/m.jpg" },
      ],
    };
    show(<PhoneViewer sets={[media]} live={null} prefsScope="band" video={video} />);
    expect(pictures()).toEqual(["a.jpg", "b.jpg", "c.jpg", "d.jpg"]);
    show(
      <PhoneViewer
        sets={[message]}
        live={{ setId: "msg", slideId: "p" }}
        prefsScope="band"
        video={video}
      />,
    );
    expect(pictures()).toEqual(["m.jpg"]);
  });

  it("plays the live video along, muted, and shows the others still", () => {
    show(<PhoneViewer sets={[media]} live={live("d")} prefsScope="band" video={video} />);
    const still = host.querySelector("video")!;
    expect(still.src).toContain("#t=");
    show(<PhoneViewer sets={[media]} live={live("v")} prefsScope="band" video={video} />);
    const playing = host.querySelector('[aria-current="true"] video') as HTMLVideoElement;
    expect(playing.muted).toBe(true);
    expect(playing.src).not.toContain("#t=");
  });

  it("loads everything on the gathering link, as before", () => {
    show(<PhoneViewer sets={[media]} />);
    expect(pictures()).toEqual(["a.jpg", "b.jpg", "c.jpg", "d.jpg"]);
  });
});

describe("the leader's own band view", () => {
  it("keeps in step with what the screen reports, stamped as it comes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(7_000);
    const host = document.createElement("div");
    const root = createRoot(host);
    let clock: StoreApi<VideoClock | null> | null = null;
    function Probe() {
      clock = useVideoClock();
      return null;
    }
    act(() => root.render(<Probe />));
    expect(clock!.getState()).toBeNull();
    act(() => useVideoTime.setState({ slideId: "v", current: 12, duration: 60 }));
    expect(clock!.getState()).toEqual({ slideId: "v", current: 12, at: 7_000 });
    act(() => root.unmount());
    vi.useRealTimers();
  });
});
