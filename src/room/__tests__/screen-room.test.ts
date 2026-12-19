import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BAND_OFF_CODE,
  splitSet,
  type RemoteLive,
  type RemoteMeta,
  type RemoteToRoom,
  type RoomSession,
} from "@/lib/remote-protocol";
import type { Set as PhytoSet } from "@/lib/types";

// The room itself, on a stand-in for the Worker runtime: the band's role, the
// band switch, the device count, and several drivers at once.

vi.mock("../../lib/screen-auth", () => ({ canDrive: async (token: string) => token === "good" }));

import { ScreenRoom } from "../screen-room";

type Msg = { t: string } & Record<string, unknown>;

class FakeSocket {
  readyState = 1;
  got: Msg[] = [];
  closedWith: number | null = null;
  private att: unknown = null;
  accept() {}
  send(text: string) {
    if (this.readyState !== 1) throw new Error("closed");
    this.got.push(JSON.parse(text) as Msg);
  }
  close(code: number) {
    this.closedWith ??= code;
    this.readyState = 2;
  }
  serializeAttachment(a: unknown) {
    this.att = structuredClone(a);
  }
  deserializeAttachment() {
    return this.att;
  }
  of(t: string) {
    return this.got.filter((m) => m.t === t);
  }
  last(t: string) {
    return this.of(t).at(-1);
  }
}

class FakeStorage {
  map = new Map<string, unknown>();
  async get(k: string) {
    return structuredClone(this.map.get(k));
  }
  async put(k: string, v: unknown) {
    this.map.set(k, structuredClone(v));
  }
  async delete(k: string | string[]) {
    for (const x of [k].flat()) this.map.delete(x);
  }
  async deleteAll() {
    this.map.clear();
  }
  async list({ prefix }: { prefix: string }) {
    return new Map([...this.map].filter(([k]) => k.startsWith(prefix)).sort());
  }
}

let room: ScreenRoom;
let sockets: { ws: FakeSocket; tag: string }[];
let storage: FakeStorage;
let made: FakeSocket;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000_000);
  sockets = [];
  storage = new FakeStorage();
  vi.stubGlobal("WebSocketRequestResponsePair", class {});
  vi.stubGlobal(
    "WebSocketPair",
    class {
      0 = {};
      1 = (made = new FakeSocket());
    },
  );
  // Node's own refuses a 101.
  vi.stubGlobal(
    "Response",
    class {
      constructor(
        public body: unknown,
        public init: unknown,
      ) {}
    },
  );
  const ctx = {
    storage,
    setWebSocketAutoResponse: () => {},
    acceptWebSocket: (ws: FakeSocket, [tag]: string[]) => sockets.push({ ws, tag }),
    getWebSockets: (tag: string) => sockets.filter((s) => s.tag === tag).map((s) => s.ws),
  };
  room = new ScreenRoom(ctx as never, {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function join(role: "remote" | "screen" | "band", have = ""): Promise<FakeSocket> {
  await room.fetch({
    url: `https://phyto.test/screen-room/x?role=${role}&have=${have}`,
    headers: new Headers({
      upgrade: "websocket",
      "x-room-owner": JSON.stringify({ userId: "u1", groupId: null }),
    }),
  } as Request);
  return made;
}
const say = (ws: FakeSocket, m: RemoteToRoom) =>
  room.webSocketMessage(ws as never, JSON.stringify(m));
async function driver(presenter = false): Promise<FakeSocket> {
  const ws = await join("remote");
  await say(ws, { t: "auth", token: "good", presenter });
  return ws;
}
/** The other side goes away. */
async function leave(ws: FakeSocket) {
  ws.readyState = 3;
  await room.webSocketClose(ws as never, 1001);
  sockets = sockets.filter((s) => s.ws !== ws);
}

const session: RoomSession = { gatheringId: "g1", startedAt: 999_000_000 };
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
const liveAt = (slideId: string | null): RemoteLive => ({
  setId: slideId ? "s1" : null,
  slideId,
  slideOcc: 0,
  blackout: false,
  clear: false,
  blackoutFadeMs: 0,
  videoCmd: { action: "pause", nonce: 0 },
  videoEnded: false,
  refresh: 0,
});
const bandOn = (ws: FakeSocket) => say(ws, { t: "band", on: true, session });

async function present(ws: FakeSocket) {
  await say(ws, { t: "meta", meta });
  for (const p of splitSet(song)) await say(ws, p);
  await say(ws, { t: "live", live: liveAt("a"), by: "b.1" });
}

describe("the band's role", () => {
  it("is refused while the band is off, with nothing of the gathering sent", async () => {
    await present(await driver());
    const band = await join("band");
    expect(band.closedWith).toBe(BAND_OFF_CODE);
    expect(band.got).toEqual([{ t: "off" }]);
  });

  it("gets the full replay while it's on, and doesn't count as a screen", async () => {
    const d = await driver();
    await present(d);
    await bandOn(d);
    const band = await join("band");
    expect(band.closedWith).toBeNull();
    expect(band.got.map((m) => m.t)).toEqual(["hello", "meta", "part", "live"]);
    expect(d.last("screens")).toEqual({ t: "screens", n: 0, presenters: 0 });
    expect(d.last("band")).toEqual({ t: "band", on: true, n: 1 });
    await say(d, { t: "live", live: liveAt(null) });
    expect(band.last("live")?.seq).toBe(2);
  });

  it("can't turn the band, or change the slide", async () => {
    const d = await driver();
    await bandOn(d);
    const band = await join("band");
    await say(band, { t: "band", on: false, session });
    await say(band, { t: "live", live: liveAt("a") });
    expect(band.closedWith).toBeNull();
    expect(band.of("live")).toEqual([]);
  });

  it("nor can a remote that hasn't been let in", async () => {
    const stranger = await join("remote");
    await say(stranger, { t: "band", on: true, session });
    expect((await join("band")).closedWith).toBe(BAND_OFF_CODE);
    await say(stranger, { t: "auth", token: "bad" });
    expect(stranger.closedWith).toBe(4001);
  });
});

describe("the band switch", () => {
  it("off disconnects everyone following, and every driver sees it", async () => {
    const phone = await driver();
    const desktop = await driver();
    await bandOn(phone);
    const [a, b] = [await join("band"), await join("band")];
    const screen = await join("screen");
    expect(desktop.last("band")).toEqual({ t: "band", on: true, n: 2 });
    await say(desktop, { t: "band", on: false, session });
    expect([a.closedWith, b.closedWith]).toEqual([BAND_OFF_CODE, BAND_OFF_CODE]);
    expect([a.got.at(-1), b.got.at(-1)]).toEqual([{ t: "off" }, { t: "off" }]);
    expect(screen.closedWith).toBeNull();
    expect(phone.last("band")).toEqual({ t: "band", on: false, n: 0 });
  });

  it("counts devices as they come and go, and tells a driver joining later", async () => {
    const d = await driver();
    await bandOn(d);
    const a = await join("band");
    await join("band");
    await leave(a);
    expect(d.last("band")).toEqual({ t: "band", on: true, n: 1 });
    expect((await driver()).last("band")).toEqual({ t: "band", on: true, n: 1 });
  });

  it("stays on when a driver disconnects for good; the gathering goes", async () => {
    const d = await driver();
    await present(d);
    await bandOn(d);
    const band = await join("band");
    await say(d, { t: "reset" });
    expect(band.of("reset")).toHaveLength(1);
    expect(band.closedWith).toBeNull();
    expect((await join("band")).got).toEqual([{ t: "hello", empty: true }]);
  });

  it("goes off when another gathering goes live, not when the same one reconnects", async () => {
    const d = await driver();
    await bandOn(d);
    const band = await join("band");
    await say(d, { t: "session", session });
    expect(band.closedWith).toBeNull();
    await say(d, {
      t: "session",
      session: { gatheringId: "g2", startedAt: session.startedAt + 1000 },
    });
    expect(band.closedWith).toBe(BAND_OFF_CODE);
  });
});

describe("several drivers", () => {
  it("the last change wins and reaches the others, with a receipt to its sender", async () => {
    const phone = await driver();
    const desktop = await driver();
    const screen = await join("screen");
    await say(phone, { t: "live", live: liveAt("a"), by: "phone.1" });
    await say(desktop, { t: "live", live: liveAt(null), by: "desk.1" });
    for (const ws of [phone, desktop]) {
      expect(ws.of("live").map((m) => m.by)).toEqual(["phone.1", "desk.1"]);
    }
    expect(screen.last("live")).toEqual({ t: "live", seq: 2, live: liveAt(null) });
  });

  it("one joining is told the live slide and when it changed", async () => {
    const phone = await driver();
    await present(phone);
    expect((await driver()).last("have")).toEqual({
      t: "have",
      sets: { s1: splitSet(song)[0].v },
      live: { live: liveAt("a"), at: 1_000_000_000 },
    });
  });

  it("one hears which sets the other sent", async () => {
    const phone = await driver();
    const desktop = await driver();
    await present(phone);
    expect(desktop.of("held")).toEqual([{ t: "held", id: "s1", v: splitSet(song)[0].v }]);
    expect(phone.of("held")).toEqual([]);
  });

  it("a phone hears when a desktop presenter joins and leaves", async () => {
    const phone = await driver();
    await driver();
    expect(phone.last("screens")).toEqual({ t: "screens", n: 0, presenters: 0 });
    const desktop = await driver(true);
    expect(phone.last("screens")).toEqual({ t: "screens", n: 0, presenters: 1 });
    expect((await driver()).last("screens")).toEqual({ t: "screens", n: 0, presenters: 1 });
    await leave(desktop);
    expect(phone.last("screens")).toEqual({ t: "screens", n: 0, presenters: 0 });
  });

  it("one leaving doesn't empty the room; the last one does", async () => {
    const phone = await driver();
    const desktop = await driver();
    const screen = await join("screen");
    await present(phone);
    await say(phone, { t: "reset" });
    expect(screen.of("reset")).toEqual([]);
    await leave(phone);
    await say(desktop, { t: "reset" });
    expect(screen.of("reset")).toHaveLength(1);
  });
});

it("a reconnecting band device only gets the sets that changed", async () => {
  const d = await driver();
  await present(d);
  await bandOn(d);
  const band = await join("band", `s1.${splitSet(song)[0].v}`);
  expect(band.got.map((m) => m.t)).toEqual(["hello", "meta", "live"]);
});

describe("a playing video's time", () => {
  const time = { t: "vtime", slideId: "v", current: 12.5, duration: 60 } as const;

  it("from a screen reaches the drivers and the band", async () => {
    const d = await driver();
    await bandOn(d);
    const b = await join("band");
    const screen = await join("screen");
    await room.webSocketMessage(screen as never, JSON.stringify(time));
    expect(d.last("vtime")).toEqual(time);
    expect(b.last("vtime")).toEqual(time);
    expect(screen.of("vtime")).toEqual([]);
  });

  it("from the desktop's Stage Output reaches the band and the other drivers", async () => {
    const desk = await driver(true);
    const phone = await driver();
    await bandOn(desk);
    const b = await join("band");
    await say(desk, time);
    expect(b.last("vtime")).toEqual(time);
    expect(phone.last("vtime")).toEqual(time);
    expect(desk.of("vtime")).toEqual([]);
  });

  it("isn't taken from a band socket or a driver not let in", async () => {
    const d = await driver();
    await bandOn(d);
    const b = await join("band");
    await room.webSocketMessage(b as never, JSON.stringify(time));
    const stranger = await join("remote");
    await say(stranger, time);
    expect(d.of("vtime")).toEqual([]);
    expect(b.of("vtime")).toEqual([]);
  });
});
