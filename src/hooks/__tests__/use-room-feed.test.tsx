import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRoomFeed, type RoomFeed } from "../use-room-feed";
import {
  BAND_OFF_CODE,
  splitSet,
  type RemoteLive,
  type RemoteMeta,
  type RoomToScreen,
} from "@/lib/remote-protocol";
import type { Set as PhytoSet } from "@/lib/types";

// The one room connection the TV screen and the band link share: replay,
// ordering, reset, reconnect (with the sets it still holds) and sending.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e?: { code: number }) => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  // Test side.
  open() {
    act(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  receive(m: RoomToScreen) {
    act(() => this.onmessage?.({ data: JSON.stringify(m) }));
  }
  drop(code = 1006) {
    act(() => {
      this.readyState = 3;
      this.onclose?.({ code });
    });
  }
}

const latest = () => FakeSocket.all[FakeSocket.all.length - 1];

const meta: RemoteMeta = {
  gatheringId: "g1",
  setIds: ["s1"],
  background: { bg: "black", bgDim: 0 },
  fadeMs: 0,
};
const song: PhytoSet = {
  id: "s1",
  name: "Song",
  kind: "song",
  slides: [{ id: "a", kind: "lyric", lines: ["(G)Hello"] }],
  createdAt: 0,
  updatedAt: 0,
};
const liveAt = (slideId: string): RemoteLive => ({
  setId: "s1",
  slideId,
  slideOcc: 0,
  blackout: false,
  clear: false,
  blackoutFadeMs: 0,
  videoCmd: { action: "pause", nonce: 0 },
  videoEnded: false,
  refresh: 0,
});

let host: HTMLDivElement;
let root: Root;
let feed: RoomFeed;

function Harness({ role }: { role: "band" | "screen" }) {
  feed = useRoomFeed("my-church", role);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function start(role: "band" | "screen" = "band") {
  act(() => root.render(<Harness role={role} />));
  const s = latest();
  s.open();
  return s;
}

describe("useRoomFeed", () => {
  it("joins the room in its role and takes the replay", () => {
    const s = start("band");
    expect(s.url).toContain("/screen-room/my-church?role=band");
    s.receive({ t: "hello", empty: false });
    s.receive({ t: "meta", meta });
    for (const p of splitSet(song, 20)) s.receive(p);
    s.receive({ t: "live", seq: 3, live: liveAt("a") });
    expect(feed.connected).toBe(true);
    expect(feed.meta).toEqual(meta);
    expect(feed.sets.s1).toEqual(song);
    expect(feed.live?.slideId).toBe("a");
  });

  it("never lets an older live change replace a newer one", () => {
    const s = start();
    s.receive({ t: "live", seq: 5, live: liveAt("b") });
    s.receive({ t: "live", seq: 4, live: liveAt("a") });
    expect(feed.live?.slideId).toBe("b");
    s.receive({ t: "live", seq: 6, live: liveAt("c") });
    expect(feed.live?.slideId).toBe("c");
  });

  it("clears everything on reset, and on an empty hello", () => {
    const s = start();
    s.receive({ t: "meta", meta });
    for (const p of splitSet(song)) s.receive(p);
    s.receive({ t: "live", seq: 9, live: liveAt("a") });
    s.receive({ t: "reset" });
    expect(feed.meta).toBeNull();
    expect(feed.sets).toEqual({});
    expect(feed.live).toBeNull();
    // After a reset the sequence starts over.
    s.receive({ t: "live", seq: 1, live: liveAt("b") });
    expect(feed.live?.slideId).toBe("b");
    s.receive({ t: "hello", empty: true });
    expect(feed.live).toBeNull();
  });

  it("reconnects after a drop, keeping the last state and naming the sets it holds", () => {
    const s = start();
    s.receive({ t: "meta", meta });
    const parts = splitSet(song);
    for (const p of parts) s.receive(p);
    s.receive({ t: "live", seq: 7, live: liveAt("a") });
    s.drop();
    expect(feed.connected).toBe(false);
    expect(feed.live?.slideId).toBe("a");
    act(() => vi.advanceTimersByTime(1000));
    const again = latest();
    expect(again).not.toBe(s);
    expect(decodeURIComponent(again.url)).toContain(`have=s1.${parts[0].v}`);
    again.open();
    // The room's sequence carries on; the replayed live is accepted.
    again.receive({ t: "hello", empty: false });
    again.receive({ t: "live", seq: 7, live: liveAt("a") });
    expect(feed.connected).toBe(true);
    expect(feed.sets.s1).toEqual(song);
  });

  it("reconnects at once when the page comes back from sleep", () => {
    const s = start();
    s.drop();
    const count = FakeSocket.all.length;
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(FakeSocket.all.length).toBe(count + 1);
  });

  it("keeps the playing video's time, stamped when it came, outside React's state", () => {
    const s = start("band");
    const before = feed;
    vi.setSystemTime(5000);
    s.receive({ t: "vtime", slideId: "v", current: 3, duration: 60 });
    expect(feed.videoClock.getState()).toEqual({ slideId: "v", current: 3, at: 5000 });
    // Nothing re-rendered for it.
    expect(feed).toBe(before);
  });

  it("sends only while connected", () => {
    const s = start("screen");
    act(() => feed.send({ t: "ended", nonce: 2 }));
    expect(s.sent).toContain(JSON.stringify({ t: "ended", nonce: 2 }));
    s.drop();
    act(() => feed.send({ t: "ended", nonce: 3 }));
    expect(s.sent).not.toContain(JSON.stringify({ t: "ended", nonce: 3 }));
  });

  it("says the band is off, keeps nothing up, and picks up once it's on", () => {
    const s = start("band");
    s.receive({ t: "hello", empty: false });
    s.receive({ t: "meta", meta });
    for (const p of splitSet(song)) s.receive(p);
    s.receive({ t: "live", seq: 2, live: liveAt("a") });
    expect(feed.off).toBe(false);
    // Told before the close, which can take a while to show.
    s.receive({ t: "off" });
    expect(feed).toMatchObject({ off: true, meta: null, sets: {}, live: null });
    act(() => vi.advanceTimersByTime(10_000));
    const again = latest();
    expect(again).not.toBe(s);
    expect(again.url).not.toContain("have=");
    again.open();
    expect(feed.off).toBe(true);
    again.receive({ t: "hello", empty: false });
    expect(feed.off).toBe(false);
  });

  it("a close with the band's own code reads the same as being told", () => {
    const s = start("band");
    s.drop(BAND_OFF_CODE);
    expect(feed.off).toBe(true);
    // An ordinary drop doesn't.
    act(() => vi.advanceTimersByTime(10_000));
    const again = latest();
    again.open();
    again.receive({ t: "hello", empty: true });
    again.drop();
    expect(feed.off).toBe(false);
  });
});
