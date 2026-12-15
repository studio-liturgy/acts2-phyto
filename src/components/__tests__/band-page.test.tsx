import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { RoomFeed } from "@/hooks/use-room-feed";
import type { Set as PhytoSet } from "@/lib/types";
import type { VideoClock } from "@/lib/video-time";
import { createStore } from "zustand/vanilla";

// The band page on top of the room's feed.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let feed: RoomFeed;
vi.mock("@/hooks/use-room-feed", () => ({ useRoomFeed: () => feed }));
const { Route } = await import("@/routes/band.$slug");

const song = (id: string, word: string): PhytoSet => ({
  id,
  name: `Song ${id}`,
  kind: "song",
  createdAt: 0,
  updatedAt: 0,
  slides: [
    { id: `${id}-v`, kind: "lyric", section: "Verse 1", lines: [`${word} verse`] },
    { id: `${id}-c`, kind: "lyric", section: "Chorus", lines: [`${word} chorus`] },
  ],
});
const at = (setId: string, slideId: string, slideOcc?: number) => ({
  setId,
  slideId,
  slideOcc,
  blackout: false,
  clear: false,
});
const presenting: RoomFeed = {
  meta: { gatheringId: "g", setIds: ["a", "b", "a"], background: {} as never, fadeMs: 0 },
  sets: { a: song("a", "First"), b: song("b", "Second") },
  live: at("a", "a-v"),
  connected: true,
  off: false,
  videoClock: createStore<VideoClock | null>(() => null),
  send: () => {},
};

describe("the band page", () => {
  let host: HTMLDivElement;
  let root: Root;
  const Page = Route.options.component!;
  const show = (f: Partial<RoomFeed>) => {
    feed = { ...feed, ...f };
    act(() => root.render(<Page />));
  };
  const live = () => host.querySelector('[aria-current="true"]')?.textContent;

  beforeEach(() => {
    vi.useFakeTimers();
    Element.prototype.scrollTo = (() => {}) as typeof Element.prototype.scrollTo;
    vi.spyOn(Route, "useParams").mockReturnValue({ slug: "my-church" } as never);
    feed = presenting;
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

  it("follows the live slide across the gathering", () => {
    show({});
    expect(live()).toBe("First verse");
    show({ live: at("b", "b-c") });
    expect(live()).toBe("Second chorus");
  });

  it("gives a set that plays twice one tab", () => {
    show({});
    const tabs = [...host.querySelectorAll("button")].map((b) => b.textContent);
    expect(tabs.filter((t) => t?.startsWith("Song a"))).toHaveLength(1);
  });

  it("plays songs in the gathering's order, without its hidden sections", () => {
    show({ meta: { ...presenting.meta!, arranged: { a: ["Chorus#0", "Verse 1#0", "Chorus#0"] } } });
    show({ live: at("a", "a-c", 1) });
    const slides = [...host.querySelectorAll(".border-l-4")];
    expect(slides.map((s) => s.textContent)).toEqual([
      "First chorus",
      "First verse",
      "First chorus",
    ]);
    expect(slides[2].getAttribute("aria-current")).toBe("true");
    show({ meta: { ...presenting.meta!, hidden: { a: ["Verse 1#0"] } } });
    expect(host.textContent).not.toContain("First verse");
  });

  it("says so when the band is off, and when nobody is presenting", () => {
    show({ off: true, meta: null, sets: {}, live: null });
    expect(host.textContent).toContain("The band is off");
    show({ off: false });
    expect(host.textContent).toContain("Waiting");
  });

  it("keeps the words up while reconnecting, and only mentions a longer drop", () => {
    show({});
    show({ connected: false });
    expect(live()).toBe("First verse");
    expect(host.querySelector('[role="status"]')).toBeNull();
    act(() => void vi.advanceTimersByTime(2500));
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    show({ connected: true });
    expect(host.querySelector('[role="status"]')).toBeNull();
  });
});
