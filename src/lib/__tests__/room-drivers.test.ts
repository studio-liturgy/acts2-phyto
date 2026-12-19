import { describe, expect, it } from "vitest";
import {
  bandIsOver,
  followsRoomLive,
  liveFrom,
  plainLive,
  type RemoteLive,
} from "../remote-protocol";

const live = (setId: string | null): RemoteLive => ({
  setId,
  slideId: setId && "a",
  blackout: false,
  clear: false,
});

describe("followsRoomLive", () => {
  const base = {
    room: { live: live("s1"), at: 100 },
    setIds: ["s1", "s2"],
    reconnect: false,
    changedHere: false,
    localSetId: "s2" as string | null,
    localAt: 50,
  };
  it("the newer change wins on a first connect", () => {
    expect(followsRoomLive(base)).toBe(true);
    expect(followsRoomLive({ ...base, localAt: 150 })).toBe(false);
  });
  it("with nothing live here, the room's slide is kept however old", () => {
    expect(followsRoomLive({ ...base, localSetId: null, localAt: 150 })).toBe(true);
  });
  it("a reconnect follows the room, unless the slide changed here meanwhile", () => {
    expect(followsRoomLive({ ...base, reconnect: true, localAt: 150 })).toBe(true);
    expect(followsRoomLive({ ...base, reconnect: true, changedHere: true })).toBe(false);
  });
  it("an empty room, or another gathering's leftover slide, is never followed", () => {
    expect(followsRoomLive({ ...base, room: undefined })).toBe(false);
    expect(followsRoomLive({ ...base, setIds: ["s9"] })).toBe(false);
  });
});

describe("bandIsOver", () => {
  const min = 60_000;
  const band = { at: 100 * min, session: { gatheringId: "g1", startedAt: 99 * min } };
  it("the same session keeps it, even with a clock a little ahead", () => {
    expect(bandIsOver(band, { gatheringId: "g1", startedAt: 99 * min })).toBe(false);
    expect(bandIsOver(band, { gatheringId: "g1", startedAt: 102 * min })).toBe(false);
  });
  it("the same gathering going live again later ends it", () => {
    expect(bandIsOver(band, { gatheringId: "g1", startedAt: 200 * min })).toBe(true);
  });
  it("a newer gathering ends it; a device still on an older one doesn't", () => {
    expect(bandIsOver(band, { gatheringId: "g2", startedAt: 100 * min })).toBe(true);
    expect(bandIsOver(band, { gatheringId: "g0", startedAt: 50 * min })).toBe(false);
  });
});

it("liveFrom tells this window, this browser and other devices apart", () => {
  expect(liveFrom("b1.w1", "b1.w1")).toBe("me");
  expect(liveFrom("b1.w2", "b1.w1")).toBe("browser");
  expect(liveFrom("b2.w1", "b1.w1")).toBe("other");
  expect(liveFrom(undefined, "b1.w1")).toBe("other");
});

it("plainLive reads the same after a trip over the wire", () => {
  const l = live("s1");
  expect(JSON.stringify(plainLive(JSON.parse(JSON.stringify(plainLive(l)))))).toBe(
    JSON.stringify(plainLive(l)),
  );
});
