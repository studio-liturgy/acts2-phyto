import { describe, expect, it } from "vitest";
import {
  PartsBuffer,
  contentHash,
  haveParam,
  parseHave,
  parseMessage,
  partsToReplay,
  reconnectDelay,
  roomPath,
  screenLinkUrl,
  splitSet,
} from "../remote-protocol";
import {
  centredIndex,
  crossSet,
  gatheringRun,
  remapRunIndex,
  runIndex,
  runKey,
  slotSections,
  stepRun,
} from "../remote-run";
import type { Set as PhytoSet, Slide } from "../types";

const lyric = (id: string, section?: string): Slide => ({ id, kind: "lyric", section });
const song = (id: string, slides: Slide[]): PhytoSet => ({
  id,
  name: id,
  kind: "song",
  slides,
  createdAt: 0,
  updatedAt: 0,
});

describe("set parts", () => {
  const big: PhytoSet = {
    ...song("s1", [lyric("a", "Verse")]),
    slides: [{ id: "img", kind: "image", imageUrl: "data:image/png;base64," + "x".repeat(1000) }],
  };

  it("a set splits into parts and comes back whole", () => {
    const parts = splitSet(big, 300);
    expect(parts.length).toBeGreaterThan(3);
    expect(new Set(parts.map((p) => p.v)).size).toBe(1);
    const buf = new PartsBuffer();
    const out = parts.map((p) => buf.add(p));
    expect(out.slice(0, -1).every((o) => o === null)).toBe(true);
    expect(out[out.length - 1]).toEqual(big);
  });

  it("a small set is one part", () => {
    expect(splitSet(song("s", [lyric("a")])).length).toBe(1);
  });

  it("parts of a newer version replace an unfinished older one", () => {
    const old = splitSet(big, 300);
    const changed = { ...big, name: "renamed" };
    const fresh = splitSet(changed, 300);
    expect(fresh[0].v).not.toBe(old[0].v);
    const buf = new PartsBuffer();
    buf.add(old[0]);
    buf.add(old[1]);
    let got: PhytoSet | null = null;
    for (const p of fresh) got = buf.add(p) ?? got;
    expect(got).toEqual(changed);
  });

  it("a mid-set part with no start is ignored", () => {
    const parts = splitSet(big, 300);
    const buf = new PartsBuffer();
    expect(buf.add(parts[2])).toBeNull();
    let got: PhytoSet | null = null;
    for (const p of parts) got = buf.add(p) ?? got;
    expect(got).toEqual(big);
  });

  it("the same part twice doesn't finish a set early", () => {
    const parts = splitSet(big, 300);
    const buf = new PartsBuffer();
    buf.add(parts[0]);
    expect(buf.add(parts[0])).toBeNull();
  });

  it("the hash changes with the content", () => {
    expect(contentHash("abc")).toBe(contentHash("abc"));
    expect(contentHash("abc")).not.toBe(contentHash("abd"));
  });
});

describe("reconnecting watchers (have)", () => {
  it("the held set versions ride in the room address and read back", () => {
    const have = { "set-1": "abc12", "set-2": "z9" };
    const path = roomPath("my-church", "band", have);
    expect(path).toBe("/screen-room/my-church?role=band&have=set-1.abc12%2Cset-2.z9");
    const q = new URL(path, "https://x.test").searchParams.get("have");
    expect(parseHave(q)).toEqual(have);
    expect(haveParam({})).toBe("");
    expect(roomPath("my-church", "band", {})).toBe("/screen-room/my-church?role=band");
  });

  it("anything malformed is skipped, so the worst case is a full replay", () => {
    expect(parseHave(null)).toEqual({});
    expect(parseHave("nodot,.v,id.,ok.v1")).toEqual({ ok: "v1" });
  });

  it("replays only the sets the watcher doesn't hold at the room's version", () => {
    const a = splitSet(song("a", [lyric("x")]), 20);
    const b = splitSet(song("b", [lyric("y")]), 20);
    const c = splitSet(song("c", [lyric("z")]), 20);
    const room = { a: a[0].v, b: b[0].v }; // c is still arriving
    const watcher = { a: a[0].v, b: "older", c: c[0].v };
    const sent = partsToReplay([...a, ...b, ...c], room, watcher);
    expect(new Set(sent.map((p) => p.id))).toEqual(new Set(["b", "c"]));
    expect(sent).toHaveLength(b.length + c.length);
    expect(partsToReplay([...a, ...b], room, {})).toHaveLength(a.length + b.length);
  });
});

describe("messages and links", () => {
  it("parses JSON objects with a type only", () => {
    expect(parseMessage('{"t":"reset"}')).toEqual({ t: "reset" });
    expect(parseMessage("pong")).toBeNull();
    expect(parseMessage('{"x":1}')).toBeNull();
    expect(parseMessage(new ArrayBuffer(2))).toBeNull();
  });
  it("builds the room path and the screen link", () => {
    expect(roomPath("my-church", "remote")).toBe("/screen-room/my-church?role=remote");
    expect(screenLinkUrl("https://phytoexp.live", "my-church")).toBe(
      "https://phytoexp.live/screen/my-church",
    );
  });
  it("backs off to 10 seconds", () => {
    expect([0, 1, 2, 3, 4, 9].map(reconnectDelay)).toEqual([1000, 2000, 4000, 8000, 10000, 10000]);
  });
});

describe("gathering run", () => {
  const sets = {
    s1: song("s1", [lyric("v", "Verse"), lyric("c", "Chorus")]),
    s2: song("s2", [lyric("x")]),
  };

  it("plays each set in its arrangement, sets one after another", () => {
    const run = gatheringRun(["s1", "missing", "s2"], sets, {
      s1: ["Verse#0", "Chorus#0", "Chorus#0"],
    });
    expect(run.map((p) => `${p.setId}:${p.slideId}:${p.occ}`)).toEqual([
      "s1:v:0",
      "s1:c:0",
      "s1:c:1",
      "s2:x:0",
    ]);
    expect(run[3].slot).toBe(2);
  });

  it("leaves out hidden sections", () => {
    const run = gatheringRun(["s1"], sets, {}, { s1: ["Verse#0"] });
    expect(run.map((p) => p.slideId)).toEqual(["c"]);
  });

  it("finds the live slide, repeats included", () => {
    const run = gatheringRun(["s1", "s2"], sets, { s1: ["Verse#0", "Chorus#0", "Chorus#0"] });
    expect(runIndex(run, { setId: "s1", slideId: "c", slideOcc: 1 })).toBe(2);
    expect(runIndex(run, { setId: "s1", slideId: "c", slideOcc: 5 })).toBe(1);
    expect(runIndex(run, { setId: null, slideId: null })).toBe(-1);
  });

  it("steps across sets and stops at the ends", () => {
    const run = gatheringRun(["s1", "s2"], sets);
    expect(stepRun(run, -1, 1)).toEqual(run[0]);
    expect(stepRun(run, -1, -1)).toBeNull();
    expect(stepRun(run, 1, 1)?.setId).toBe("s2");
    expect(stepRun(run, 2, 1)).toBeNull();
    expect(stepRun(run, 0, -1)).toBeNull();
  });

  it("lists a set's sections in play order with their first slide", () => {
    const two = {
      s1: song("s1", [lyric("v1", "Verse"), lyric("v2", "Verse"), lyric("c", "Chorus")]),
      s2: song("s2", [lyric("x")]),
    };
    const run = gatheringRun(["s1", "s2"], two, { s1: ["Chorus#0", "Verse#0", "Chorus#0"] });
    expect(slotSections(run, 0)).toEqual([
      { entryKey: "Chorus#0@0", sectionKey: "Chorus#0", start: 0, end: 0 },
      { entryKey: "Verse#0@0", sectionKey: "Verse#0", start: 1, end: 2 },
      { entryKey: "Chorus#0@1", sectionKey: "Chorus#0", start: 3, end: 3 },
    ]);
    expect(run[0].named).toBe(true);
    expect(run[4].named).toBe(false);
    expect(slotSections(run, 1).map((s) => s.start)).toEqual([4]);
  });

  it("picks the item nearest the scroller's middle", () => {
    const items = [0, 1, 2, 3].map((i) => ({ left: i * 100, width: 100 }));
    expect(centredIndex(items, 0, 100)).toBe(0);
    expect(centredIndex(items, 160, 100)).toBe(2);
    expect(centredIndex([], 0, 100)).toBe(-1);
  });
});

describe("remapRunIndex", () => {
  // An edit to an earlier song moves every later slide: the remote keeps
  // following the same slide, not the same number.
  const a2 = song("a", [lyric("a1"), lyric("a2")]);
  const a3 = song("a", [lyric("a1"), lyric("a2"), lyric("a3")]);
  const b = song("b", [lyric("b1"), lyric("b2")]);
  const before = gatheringRun(["a", "b"], { a: a2, b });
  const after = gatheringRun(["a", "b"], { a: a3, b });

  it("finds the same slide after an earlier song grows", () => {
    expect(runKey(before[3])).toBe("b:b2:0");
    expect(remapRunIndex(before, after, 3)).toBe(4);
    expect(after[4].slideId).toBe("b2");
  });

  it("finds it after a song is added in front", () => {
    const c = song("c", [lyric("c1")]);
    const added = gatheringRun(["c", "a", "b"], { a: a2, b, c });
    expect(remapRunIndex(before, added, 2)).toBe(3);
    expect(added[3].slideId).toBe("b1");
  });

  it("picks the nearest copy when a set appears twice", () => {
    const twice = gatheringRun(["b", "a", "b"], { a: a2, b });
    const twiceMore = gatheringRun(["b", "a", "b"], { a: a3, b });
    expect(remapRunIndex(twice, twiceMore, 4)).toBe(5);
    expect(remapRunIndex(twice, twiceMore, 0)).toBe(0);
  });

  it("keeps the index in range when the slide is gone", () => {
    const gone = gatheringRun(["a"], { a: a2, b });
    expect(remapRunIndex(before, gone, 3)).toBe(1);
    expect(remapRunIndex(before, [], 3)).toBe(-1);
    expect(remapRunIndex(before, after, -1)).toBe(-1);
  });
});

describe("crossSet", () => {
  // The desktop presenter's pedal at either end of a song: on into the next
  // item of the gathering, or back to the previous one's last slide.
  const a = song("a", [lyric("a1", "Verse"), lyric("a2", "Chorus")]);
  const b = song("b", [lyric("b1"), lyric("b2")]);
  const v: PhytoSet = { ...song("v", [lyric("v1")]), kind: "media" };
  const sets = { a, b, v };
  const at = (setId: string, slideId: string, slideOcc = 0) => ({ setId, slideId, slideOcc });

  it("steps from a song's last slide to the next item's first", () => {
    const run = gatheringRun(["a", "v", "b"], sets);
    expect(crossSet(run, at("a", "a2"), 1)).toMatchObject({ setId: "v", slideId: "v1" });
    expect(crossSet(run, at("v", "v1"), 1)).toMatchObject({ setId: "b", slideId: "b1" });
  });

  it("steps back to the previous item's last slide", () => {
    const run = gatheringRun(["a", "v", "b"], sets);
    expect(crossSet(run, at("b", "b1"), -1)).toMatchObject({ setId: "v", slideId: "v1" });
    expect(crossSet(run, at("v", "v1"), -1)).toMatchObject({ setId: "a", slideId: "a2" });
  });

  it("lands on the last slide as arranged, repeats included", () => {
    const run = gatheringRun(["a", "b"], sets, { a: ["Verse#0", "Chorus#0", "Chorus#0"] });
    expect(crossSet(run, at("b", "b1"), -1)).toMatchObject({ slideId: "a2", occ: 1 });
  });

  it("stops at either end of the gathering, and outside it", () => {
    const run = gatheringRun(["a", "b"], sets);
    expect(crossSet(run, at("b", "b2"), 1)).toBeNull();
    expect(crossSet(run, at("a", "a1"), -1)).toBeNull();
    expect(crossSet(run, at("v", "v1"), 1)).toBeNull();
  });
});
