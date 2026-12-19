import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) },
  },
}));

import { db } from "../db";
import { useRemote } from "../remote-client";
import { useVideoTime } from "../video-time";
import { useGatheringSections, useLibrary, useLive } from "../store";
import { plainLive, type RemoteToRoom, type RoomToRemote } from "../remote-protocol";
import type { Gathering, Set as PhytoSet } from "../types";

// Driving the room: the phone remote and the desktop presenter, what each
// sends, and how a change made on another device lands here.

class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: RemoteToRoom[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    if (text !== "ping") this.sent.push(JSON.parse(text) as RemoteToRoom);
  }
  close() {
    this.readyState = 3;
  }
  receive(m: RoomToRemote) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
  of<T extends RemoteToRoom["t"]>(t: T) {
    return this.sent.filter((m) => m.t === t) as Extract<RemoteToRoom, { t: T }>[];
  }
}
const latest = () => FakeSocket.all[FakeSocket.all.length - 1];

const song = (id: string): PhytoSet => ({
  id,
  name: id,
  kind: "song",
  slides: ["a", "b", "c"].map((s) => ({ id: `${id}-${s}`, kind: "lyric", lines: [s] })),
  createdAt: 0,
  updatedAt: 0,
});
const NOW = 1_800_000_000_000;
const gathering = {
  id: "g1",
  name: "Sunday",
  setIds: ["s1", "s2"],
  is_live: true,
  live_started_at: NOW - 60_000,
  createdAt: 0,
  updatedAt: 0,
} as unknown as Gathering;

// The store mirrors its database, and the first read lands whenever it's
// ready: see one through first, so a late one can't replace the gathering
// these tests set up.
beforeAll(async () => {
  await db.sets.put(song("marker"));
  await vi.waitFor(() => expect(useLibrary.getState().sets.marker).toBeDefined(), 8000);
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  useLibrary.setState({
    gatherings: { g1: gathering },
    sets: { s1: song("s1"), s2: song("s2"), other: song("other") },
  });
  useLive.getState().setLive({ setId: null, slideId: null, blackout: false, clear: false });
});
afterEach(() => {
  useRemote.getState().stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Have = Extract<RoomToRemote, { t: "have" }>;
async function letIn(have: Omit<Have, "t"> = { sets: {} }, band = { on: false, n: 0 }) {
  const s = latest();
  s.readyState = 1;
  s.onopen?.();
  await vi.advanceTimersByTimeAsync(0);
  s.receive({ t: "auth", ok: true });
  s.receive({ t: "screens", n: 0 });
  s.receive({ t: "band", ...band });
  s.receive({ t: "have", ...have });
  return s;
}
const desktop = () => useRemote.getState().joinAsPresenter("g1", "my-church");
const phone = () => useRemote.getState().start("g1", "my-church");
const roomLive = (setId: string, slideId: string) =>
  plainLive({ setId, slideId, slideOcc: 0, blackout: false, clear: false });
/** The room's receipt for the last live change sent. */
function receipt(s: FakeSocket) {
  const m = s.of("live").at(-1)!;
  s.receive({ t: "live", seq: 1, live: m.live, by: m.by });
}

describe("the desktop presenter in the room", () => {
  it("signs in and sends the live slide, leaving the phone's screens alone", async () => {
    useLive.getState().go("s1", "s1-a");
    desktop();
    const s = await letIn();
    expect(s.url).toContain("role=remote");
    expect(s.sent[0]).toEqual({ t: "auth", token: "tok", presenter: true });
    expect(s.of("session")).toEqual([
      { t: "session", session: { gatheringId: "g1", startedAt: NOW - 60_000 } },
    ]);
    expect(s.of("live").at(-1)?.live.slideId).toBe("s1-a");
    expect(useRemote.getState()).toMatchObject({ mode: "presenter", status: "idle", online: true });
  });

  it("sends the sets only once something follows: the band, or a screen", async () => {
    desktop();
    const s = await letIn();
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.of("meta")).toEqual([]);
    expect(s.of("part")).toEqual([]);
    s.receive({ t: "band", on: true, n: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.of("meta")).toHaveLength(1);
    expect(s.of("part").map((p) => p.id)).toEqual(["s1", "s2"]);
  });

  it("sends the leader's key and capo with the gathering, and again when they change", async () => {
    useGatheringSections.getState().setLead("g1", { s1: { key: "A" } });
    desktop();
    const s = await letIn({ sets: {} }, { on: true, n: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.of("meta").at(-1)?.meta.lead).toEqual({ s1: { key: "A" } });
    useGatheringSections.getState().setLead("g1", { s1: { key: "A", capo: 2 } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.of("meta").at(-1)?.meta.lead).toEqual({ s1: { key: "A", capo: 2 } });
    useGatheringSections.getState().setLead("g1", {});
  });

  it("doesn't send a set another driver already did", async () => {
    desktop();
    const first = await letIn({ sets: {} }, { on: true, n: 0 });
    const v = first.of("part").find((p) => p.id === "s1")!.v;
    useRemote.getState().stop();
    desktop();
    const s = await letIn();
    s.receive({ t: "held", id: "s1", v });
    s.receive({ t: "band", on: true, n: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.of("part").map((p) => p.id)).toEqual(["s2"]);
  });

  it("a set outside the gathering shows as nothing live", async () => {
    desktop();
    const s = await letIn();
    useLive.getState().go("other", "other-a");
    expect(s.of("live").at(-1)?.live).toMatchObject({ setId: null, slideId: null });
    expect(useLive.getState().slideId).toBe("other-a");
  });

  it("the session ending turns the band off and empties the room", async () => {
    desktop();
    const s = await letIn({ sets: {} }, { on: true, n: 2 });
    useLibrary.setState({
      gatherings: { g1: { ...gathering, is_live: false, live_started_at: null } },
    });
    await vi.advanceTimersByTimeAsync(9000);
    expect(s.sent.slice(-2)).toMatchObject([{ t: "band", on: false }, { t: "reset" }]);
    expect(useRemote.getState()).toMatchObject({ mode: null, band: { on: false, n: 0 } });
  });
});

describe("several devices changing the slide", () => {
  it("another device's change lands here, and isn't sent back", async () => {
    useLive.getState().go("s1", "s1-a");
    desktop();
    const s = await letIn();
    receipt(s);
    const sent = s.of("live").length;
    s.receive({ t: "live", seq: 5, live: roomLive("s2", "s2-b"), by: "phone.1" });
    expect(useLive.getState()).toMatchObject({ setId: "s2", slideId: "s2-b" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.of("live")).toHaveLength(sent);
  });

  it("a change crossing this one's on the way loses to it", async () => {
    phone();
    const s = await letIn();
    receipt(s);
    useLive.getState().go("s1", "s1-c");
    s.receive({ t: "live", seq: 6, live: roomLive("s2", "s2-a"), by: "desk.1" });
    expect(useLive.getState().slideId).toBe("s1-c");
    receipt(s);
    s.receive({ t: "live", seq: 8, live: roomLive("s2", "s2-a"), by: "desk.1" });
    expect(useLive.getState().slideId).toBe("s2-a");
  });

  it("a slide that hasn't synced here yet waits for it", async () => {
    useLive.getState().go("s1", "s1-a");
    desktop();
    const s = await letIn();
    receipt(s);
    s.receive({ t: "live", seq: 5, live: roomLive("new", "new-a"), by: "phone.1" });
    expect(useLive.getState().slideId).toBe("s1-a");
    useLibrary.setState((l) => ({ sets: { ...l.sets, new: song("new") } }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(useLive.getState().slideId).toBe("new-a");
  });

  it("opening the presenter mid-service follows the live slide, not an old one here", async () => {
    vi.setSystemTime(NOW - 3_600_000);
    useLive.getState().go("s1", "s1-a");
    vi.setSystemTime(NOW);
    desktop();
    const s = await letIn({ sets: {}, live: { live: roomLive("s2", "s2-c"), at: NOW - 5000 } });
    expect(useLive.getState().slideId).toBe("s2-c");
    expect(s.of("live")).toEqual([]);
  });

  it("a slide changed while reconnecting goes out on return", async () => {
    phone();
    const s = await letIn();
    receipt(s);
    s.drop();
    useLive.getState().go("s1", "s1-b");
    await vi.advanceTimersByTimeAsync(300);
    const again = await letIn({ sets: {}, live: { live: roomLive("s2", "s2-a"), at: NOW + 1 } });
    expect(again).not.toBe(s);
    expect(again.of("live").at(-1)?.live.slideId).toBe("s1-b");
    expect(useLive.getState().slideId).toBe("s1-b");
  });
});

describe("what lets the phone remote control the slides", () => {
  it("a desktop presenter does, with no screen link", async () => {
    phone();
    const s = await letIn();
    expect(s.sent[0]).toEqual({ t: "auth", token: "tok" });
    expect(useRemote.getState().status).toBe("waiting");
    s.receive({ t: "screens", n: 0, presenters: 1 });
    expect(useRemote.getState().status).toBe("connected");
  });

  it("it stays while either is there, and through a short drop", async () => {
    phone();
    const s = await letIn();
    s.receive({ t: "screens", n: 1, presenters: 1 });
    s.receive({ t: "screens", n: 1, presenters: 0 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(useRemote.getState().status).toBe("connected");
    s.receive({ t: "screens", n: 0, presenters: 0 });
    await vi.advanceTimersByTimeAsync(2000);
    s.receive({ t: "screens", n: 0, presenters: 1 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(useRemote.getState().status).toBe("connected");
    s.receive({ t: "screens", n: 0, presenters: 0 });
    await vi.advanceTimersByTimeAsync(5000);
    expect(useRemote.getState().status).toBe("waiting");
  });

  it("knows whether a desktop presenter is among them, until it leaves the room", async () => {
    phone();
    const s = await letIn();
    s.receive({ t: "screens", n: 1, presenters: 1 });
    expect(useRemote.getState().presenters).toBe(1);
    s.receive({ t: "screens", n: 1, presenters: 0 });
    expect(useRemote.getState().presenters).toBe(0);
    s.receive({ t: "screens", n: 0, presenters: 2 });
    useRemote.getState().stop();
    expect(useRemote.getState().presenters).toBe(0);
  });

  it("a presenter alone isn't a reason for another to send the sets", async () => {
    desktop();
    const s = await letIn();
    s.receive({ t: "screens", n: 0, presenters: 2 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.of("part")).toEqual([]);
  });
});

describe("the band switch", () => {
  it("asks the room, and shows what the room says", async () => {
    phone();
    const s = await letIn();
    useRemote.getState().setBand(true);
    expect(s.of("band")).toMatchObject([{ on: true, session: { gatheringId: "g1" } }]);
    expect(useRemote.getState().band.on).toBe(false);
    s.receive({ t: "band", on: true, n: 3 });
    expect(useRemote.getState().band).toEqual({ on: true, n: 3 });
  });

  it("does nothing while offline", () => {
    phone();
    useRemote.getState().setBand(true);
    expect(latest().sent).toEqual([]);
  });
});

it("a phone layout taking over from the presenter doesn't empty the room", async () => {
  desktop();
  const s = await letIn();
  phone();
  expect(s.of("reset")).toEqual([]);
  expect(useRemote.getState()).toMatchObject({ mode: "remote", status: "connecting" });
});

describe("a playing video's time", () => {
  it("the desktop sends its Stage Output's, a few times a second", async () => {
    desktop();
    const s = await letIn();
    useVideoTime.setState({ slideId: "v", current: 1, duration: 60 });
    useVideoTime.setState({ slideId: "v", current: 1.1, duration: 60 });
    useVideoTime.setState({ slideId: "v", current: 1.2, duration: 60 });
    expect(s.of("vtime")).toEqual([{ t: "vtime", slideId: "v", current: 1, duration: 60 }]);
    await vi.advanceTimersByTimeAsync(300);
    expect(s.of("vtime").at(-1)).toEqual({ t: "vtime", slideId: "v", current: 1.2, duration: 60 });
  });

  it("a phone remote shows the room's, and doesn't send it back", async () => {
    phone();
    const s = await letIn();
    s.receive({ t: "vtime", slideId: "v", current: 7, duration: 60 });
    expect(useVideoTime.getState()).toMatchObject({ slideId: "v", current: 7 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.of("vtime")).toEqual([]);
  });
});

describe("leading the band from this phone, with no screen", () => {
  const session = { gatheringId: "g1", startedAt: NOW - 60_000 };
  const lead = () => useRemote.getState().leadBand("g1", "my-church");

  it("drives the room as a presenter does, and turns the band on once in", async () => {
    lead();
    expect(useRemote.getState()).toMatchObject({ mode: "presenter", leading: true });
    const s = await letIn();
    expect(s.sent[0]).toEqual({ t: "auth", token: "tok", presenter: true });
    expect(s.of("band")).toEqual([{ t: "band", on: true, session }]);
    // The room says so: the sets go, for the band to follow.
    s.receive({ t: "band", on: true, n: 0 });
    await vi.advanceTimersByTimeAsync(1000);
    expect([...new Set(s.of("part").map((p) => p.id))]).toEqual(["s1", "s2"]);
    useLive.getState().go("s1", "s1-a");
    expect(s.of("live").at(-1)?.live.slideId).toBe("s1-a");
  });

  it("starts from nothing when a slide from another gathering was left live", () => {
    useLive.getState().go("other", "other-a");
    lead();
    expect(useLive.getState().setId).toBeNull();
  });

  it("stopping turns the band off for everyone, then leaves", async () => {
    lead();
    const s = await letIn();
    useRemote.getState().endBand();
    expect(s.of("band").at(-1)).toEqual({ t: "band", on: false, session });
    expect(s.readyState).toBe(3);
    expect(useRemote.getState()).toMatchObject({ mode: null, leading: false, online: false });
  });

  it("the session ending stops it too", async () => {
    lead();
    const s = await letIn();
    useLibrary.setState({ gatherings: { g1: { ...gathering, is_live: false } } });
    await vi.advanceTimersByTimeAsync(9000);
    expect(s.of("band").at(-1)).toEqual({ t: "band", on: false, session });
    expect(useRemote.getState().leading).toBe(false);
  });
});
