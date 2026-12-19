import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PhoneViewer } from "@/components/PhoneViewer";
import type { PhoneSet, ViewerLive } from "@/lib/phone-viewer";

// The gathering viewer following the live slide (the band link): every kind
// of set, the live slide marked, and the viewer's own browsing left alone.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const song: PhoneSet = {
  id: "song",
  title: "Amazing Grace",
  type: "song",
  chords: { key: "G", display: "letters" },
  slides: [
    { id: "v1", kind: "lyric", section: "Verse 1", lines: ["(G)Amazing grace", "How sweet"] },
    { id: "v1b", kind: "lyric", section: "Verse 1", lines: ["That saved"] },
    { id: "c", kind: "lyric", section: "Chorus", lines: ["(D)My chains are gone"] },
    { id: "v2", kind: "lyric", section: "Verse 2", lines: ["Twas grace"] },
  ],
};
const callAndResponse: PhoneSet = {
  id: "car",
  title: "Psalm 136",
  type: "song",
  slides: [
    {
      id: "r1",
      kind: "lyric",
      section: "Verse 1",
      lines: ["Give thanks", "His love endures"],
      roles: ["leader", "people"],
      roleMarks: true,
      roleAlign: "split",
    },
  ],
};
const multilang: PhoneSet = {
  id: "ml",
  title: "How Great",
  type: "song",
  langs: ["en", "es"],
  langsShown: ["en"],
  slides: [
    {
      id: "m1",
      kind: "lyric",
      section: "Verse 1",
      lines: ["Oh Lord my God"],
      lineLangs: ["en"],
      linesByLang: { en: "Oh Lord my God", es: "Señor mi Dios" },
    },
  ],
};
const passage: PhoneSet = {
  id: "ps",
  title: "John 3:16-17",
  type: "scripture",
  versions: ["NIV", "RVR"],
  slides: [16, 17].map((n) => ({
    id: `j${n}`,
    kind: "scripture",
    importIndex: 0,
    lines: [`English ${n}`],
    linesByVersion: { NIV: `English ${n}`, RVR: `Spanish ${n}` },
    referencesByVersion: { NIV: "John 3:16-17", RVR: "Juan 3:16-17" },
  })),
};
const message: PhoneSet = {
  id: "msg",
  title: "Message",
  type: "message",
  slides: [
    { id: "p1", kind: "point", pointType: "statement", lines: ["God is love"] },
    { id: "s1", kind: "scripture", reference: "1 John 4:8", lines: ["Whoever does not love"] },
    { id: "i1", kind: "image", imageUrl: "https://x.test/a.jpg" },
  ],
};
const media: PhoneSet = {
  id: "media",
  title: "Media",
  type: "media",
  slides: [
    { id: "pic", kind: "image", imageUrl: "https://x.test/pic.jpg" },
    { id: "yt", kind: "video", youtubeId: "abcdefghijk" },
    { id: "file", kind: "video", videoUrl: "https://x.test/v.mp4" },
  ],
};

describe("PhoneViewer following the live slide", () => {
  let host: HTMLDivElement;
  let root: Root;
  const scrolls: ScrollToOptions[] = [];
  const show = (el: ReactElement) => act(() => root.render(el));
  const marked = () => [...host.querySelectorAll('[aria-current="true"]')];
  const live = () => marked()[0]?.textContent ?? null;
  const tab = (title: string) =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === title)!;
  const follow = (
    sets: PhoneSet[],
    at: ViewerLive | null,
    more: Partial<Parameters<typeof PhoneViewer>[0]> = {},
  ) => show(<PhoneViewer sets={sets} live={at} prefsScope="band" {...more} />);

  beforeEach(() => {
    scrolls.length = 0;
    Element.prototype.scrollTo = vi.fn((o: ScrollToOptions) => {
      scrolls.push(o);
    }) as unknown as typeof Element.prototype.scrollTo;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("marks the live slide of a song, one slide at a time, with its chords", () => {
    follow([song], { setId: "song", slideId: "v1" });
    expect(marked()).toHaveLength(1);
    expect(live()).toContain("How sweet");
    expect(live()).not.toContain("That saved");
    expect(live()).toContain("G");
    follow([song], { setId: "song", slideId: "v1b" });
    expect(live()).toContain("That saved");
    expect(live()).not.toContain("How sweet");
    follow([song], { setId: "song", slideId: "c" });
    expect(live()).toContain("chains");
  });

  it("marks the right repeat of an arranged section", () => {
    const arrangementsBySet = { song: ["Chorus#0", "Verse 1#0", "Chorus#0", "Verse 2#0"] };
    follow([song], { setId: "song", slideId: "c", slideOcc: 1 }, { arrangementsBySet });
    expect(marked()).toHaveLength(1);
    const slides = [...host.querySelectorAll(".border-l-4")];
    expect(slides.map((s) => s.textContent?.includes("chains"))).toEqual([
      true,
      false,
      false,
      true,
      false,
    ]);
    expect(slides.indexOf(marked()[0])).toBe(3);
  });

  it("skips hidden sections and still marks the right slide", () => {
    follow([song], { setId: "song", slideId: "v2" }, { hiddenBySet: { song: ["Chorus#0"] } });
    expect(host.textContent).not.toContain("chains");
    expect(live()).toContain("Twas");
  });

  it("keeps Call and Response's sides and marks", () => {
    follow([callAndResponse], { setId: "car", slideId: "r1" });
    const people = [...host.querySelectorAll("p")].find((p) => p.textContent?.includes("endures"))!;
    expect(people.className).toContain("text-right");
    expect(people.className).toContain("font-bold");
    const following = host.querySelector(".border-l-4")!.textContent;
    show(<PhoneViewer key="plain" sets={[callAndResponse]} />);
    // The same words and marks as the gathering link.
    expect(host.textContent).toContain(following!);
  });

  it("lets this phone pick its languages without losing the live slide", () => {
    follow([multilang], { setId: "ml", slideId: "m1" });
    expect(live()).toContain("Oh Lord");
    expect(live()).not.toContain("Señor");
    act(() => host.querySelector<HTMLElement>('button[aria-pressed="false"]')!.click());
    expect(live()).toContain("Señor");
  });

  it("shows a passage verse by verse, in every version, under its reference", () => {
    follow([passage], { setId: "ps", slideId: "j17" });
    expect(live()).toBe("English 17Spanish 17");
    expect(host.textContent).toContain("John 3:16-17 · Juan 3:16-17");
  });

  it("follows a message through its points, verses and pictures", () => {
    follow([message], { setId: "msg", slideId: "p1" });
    expect(live()).toBe("God is love");
    follow([message], { setId: "msg", slideId: "s1" });
    expect(live()).toBe("Whoever does not love");
    expect(host.textContent).toContain("1 John 4:8");
    follow([message], { setId: "msg", slideId: "i1" });
    expect(marked()[0].querySelector("img")?.src).toContain("a.jpg");
  });

  it("shows pictures, and videos as a still with nothing to press", () => {
    follow([media], { setId: "media", slideId: "pic" });
    expect(marked()[0].querySelector("img")?.src).toContain("pic.jpg");
    follow([media], { setId: "media", slideId: "yt" });
    expect(marked()[0].querySelector("img")?.src).toContain("abcdefghijk");
    follow([media], { setId: "media", slideId: "file" });
    const video = marked()[0].querySelector("video")!;
    expect(video.src).toContain("v.mp4");
    expect(video.controls).toBe(false);
    expect(host.querySelector("iframe")).toBeNull();
  });

  it("opens the set that goes live, and says what comes next", () => {
    follow([passage, song], { setId: "ps", slideId: "j16" });
    expect(host.textContent).toContain("Next · Key GAmazing Grace");
    follow([passage, song], { setId: "song", slideId: "v1" });
    expect(live()).toContain("How sweet");
    expect(host.textContent).not.toContain("Next");
  });

  it("says what comes next in the musician's own key and capo", async () => {
    const sets = [passage, song];
    follow(sets, { setId: "song", slideId: "v1" });
    await pick("G", "A");
    await pick("Capo", "2 · G shapes");
    follow(sets, { setId: "ps", slideId: "j16" });
    expect(host.textContent).toContain("Next · Key A · Capo 2Amazing Grace");
    // Numbers read the same with or without a capo, so it isn't named.
    act(() => tab("Amazing Grace").click());
    act(() => tab("numbers").click());
    act(() => tab("John 3:16-17").click());
    expect(host.textContent).toContain("Next · Key AAmazing Grace");
  });

  it("leaves a musician on another set, even when the next set goes live, until they follow", () => {
    const sets = [song, passage, message];
    follow(sets, { setId: "song", slideId: "v1" });
    expect(tab("Back to live")).toBeUndefined();
    act(() => tab("Message").click());
    expect(marked()).toHaveLength(0);
    follow(sets, { setId: "song", slideId: "c" });
    expect(host.textContent).toContain("God is love");
    // The next set going live doesn't take them there either.
    follow(sets, { setId: "ps", slideId: "j16" });
    expect(host.textContent).toContain("God is love");
    expect(marked()).toHaveLength(0);
    // Following again, by hand: the live set, and the sets after it.
    act(() => tab("Back to live").click());
    expect(live()).toContain("English 16");
    expect(tab("Back to live")).toBeUndefined();
    follow(sets, { setId: "msg", slideId: "p1" });
    expect(live()).toContain("God is love");
  });

  it("follows again when a musician opens the live set's own tab", () => {
    const sets = [song, passage];
    follow(sets, { setId: "song", slideId: "v1" });
    act(() => tab("John 3:16-17").click());
    act(() => tab("Amazing Grace").click());
    expect(tab("Back to live")).toBeUndefined();
    follow(sets, { setId: "ps", slideId: "j16" });
    expect(live()).toContain("English 16");
  });

  const content = () => host.querySelector<HTMLElement>(".overflow-y-auto")!;
  // The words' scrolling (the tab bar's centring scrolls sideways).
  const placed = () => scrolls.filter((o) => "top" in o).length;
  const touch = (type: string, y: number) =>
    act(() => {
      const e = new Event(type, { bubbles: true }) as Event & { touches: { clientY: number }[] };
      Object.defineProperty(e, "touches", { value: [{ clientY: y }] });
      content().dispatchEvent(e);
    });

  it("leaves a musician where they scrolled, through new slides and sets, until they follow", () => {
    const sets = [song, passage];
    follow(sets, { setId: "song", slideId: "v1" });
    // A tap that barely moves isn't scrolling.
    touch("touchstart", 300);
    touch("touchmove", 305);
    expect(tab("Back to live")).toBeUndefined();
    touch("touchmove", 200);
    const before = placed();
    follow(sets, { setId: "song", slideId: "c" });
    follow(sets, { setId: "ps", slideId: "j16" });
    expect(placed()).toBe(before);
    expect(host.textContent).toContain("Amazing");
    expect(host.textContent).not.toContain("English 16");
    act(() => tab("Back to live").click());
    expect(live()).toContain("English 16");
    expect(placed()).toBeGreaterThan(before);
  });

  it("the wheel counts as scrolling, and following again glides back to the live slide", () => {
    follow([song], { setId: "song", slideId: "v1" });
    act(() => content().dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 120 })));
    const before = placed();
    follow([song], { setId: "song", slideId: "c" });
    expect(placed()).toBe(before);
    // The live slide is still marked, so they can see where the leader is.
    expect(live()).toContain("chains");
    act(() => tab("Back to live").click());
    expect(scrolls.at(-1)?.behavior).toBe("smooth");
    follow([song], { setId: "song", slideId: "v2" });
    expect(placed()).toBe(before + 2);
  });

  it("keeps the leader's own band view, which drives, following", () => {
    const sets = [song, passage];
    follow(sets, { setId: "song", slideId: "v1" }, { onPick: () => {} });
    act(() => content().dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 120 })));
    act(() => tab("John 3:16-17").click());
    follow(sets, { setId: "song", slideId: "c" }, { onPick: () => {} });
    expect(tab("Back to live")).toBeDefined();
    follow(sets, { setId: "ps", slideId: "j16" }, { onPick: () => {} });
    expect(live()).toContain("English 16");
  });

  it("jumps to the live slide in a set just opened, then glides", () => {
    follow([song], { setId: "song", slideId: "c" });
    expect(scrolls.at(-1)?.behavior).toBe("instant");
    follow([song], { setId: "song", slideId: "v2" });
    expect(scrolls.at(-1)?.behavior).toBe("smooth");
  });

  it("opens the live set once it arrives, and the first one while nothing is live", () => {
    follow([song], null);
    expect(host.textContent).toContain("Amazing");
    expect(marked()).toHaveLength(0);
    follow([song], { setId: "ps", slideId: "j16" });
    expect(marked()).toHaveLength(0);
    follow([song, passage], { setId: "ps", slideId: "j16" });
    expect(live()).toContain("English 16");
  });

  it("changes nothing for a viewer that doesn't follow", () => {
    show(<PhoneViewer sets={[song, passage]} />);
    expect(host.querySelector(".border-l-4")).toBeNull();
    expect(host.textContent).not.toContain("Next");
    expect(host.textContent).not.toContain("(G)");
  });

  it("names a minor song's key, here and as what comes next", () => {
    const minor: PhoneSet = {
      ...song,
      id: "minor",
      title: "In Minor",
      // Stored as its relative major: Em is G, minor.
      chords: { key: "G", display: "letters", minor: true },
    };
    follow([passage, minor], { setId: "ps", slideId: "j16" });
    expect(host.textContent).toContain("Next · Key EmIn Minor");
    follow([passage, minor], { setId: "minor", slideId: "v1" });
    const keyPill = [...host.querySelectorAll("button")].find((b) => b.textContent === "Em");
    expect(keyPill).toBeDefined();
  });

  it("draws a guitarist's capo as shapes, keeping the key the band hears", async () => {
    follow([song], { setId: "song", slideId: "v1" });
    const capo = host.querySelector<HTMLElement>('button[aria-label="Capo"]')!;
    expect(capo.textContent).toBe("None");
    await act(async () => {
      capo.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const fret = [...document.querySelectorAll('[role="menuitem"]')].find((m) =>
      m.textContent?.startsWith("5 ·"),
    ) as HTMLElement;
    // G with a capo on 5: D shapes.
    expect(fret.textContent).toBe("5 · D shapes");
    await act(async () => fret.click());
    expect(capo.textContent).toBe("5");
    // The key still reads G; the live line's G chord is drawn as a D shape.
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "G")).toBe(true);
    expect(live()).toContain("D");
    expect(live()).not.toMatch(/^G/);
    expect(live()).toContain("Amazing");
  });

  const pick = async (label: string, item: string) => {
    const trigger = [...host.querySelectorAll<HTMLElement>("button")].find(
      (b) => b.getAttribute("aria-label") === label || b.textContent === label,
    )!;
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const choice = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (m) => m.textContent === item,
    )!;
    await act(async () => choice.click());
  };
  const reload = (el: ReactElement) => {
    act(() => root.unmount());
    root = createRoot(host);
    show(el);
  };

  it("brings back a musician's key, numbers and capo for each song after a reload", async () => {
    const sets = [song, { ...song, id: "other", title: "Other Song" }];
    follow(sets, { setId: "song", slideId: "v1" });
    await pick("G", "A");
    await pick("Capo", "2 · G shapes");
    act(() => tab("Other Song").click());
    act(() => tab("numbers").click());
    reload(<PhoneViewer sets={sets} live={{ setId: "song", slideId: "v1" }} prefsScope="band" />);
    expect(tab("A")).toBeDefined();
    expect(host.querySelector('button[aria-label="Capo"]')?.textContent).toBe("2");
    // A in G shapes: the G chord reads G again.
    expect(live()).toMatch(/^G/);
    act(() => tab("Other Song").click());
    // Numbers: the Key and Capo pills stay in view, dimmed and out of use.
    expect((host.querySelector('button[aria-label="Capo"]') as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(host.textContent).toContain("1");
  });

  it("in numbers, still shows the key and capo, dimmed and out of use", async () => {
    show(
      <PhoneViewer
        sets={[song]}
        live={{ setId: "song", slideId: "v1" }}
        prefsScope="band"
        leadBySet={{ song: { key: "A", capo: 2 } }}
      />,
    );
    act(() => tab("numbers").click());
    const key = tab("A") as HTMLButtonElement;
    const capo = host.querySelector<HTMLButtonElement>('button[aria-label="Capo"]')!;
    expect(key.disabled).toBe(true);
    expect(capo.disabled).toBe(true);
    expect(capo.textContent).toBe("2");
    expect(key.closest(".opacity-40")).not.toBeNull();
    // Numbers ignore the capo: A's 1 is A.
    expect(live()).toMatch(/^1/);
    act(() => tab("letters").click());
    expect((tab("A") as HTMLButtonElement).disabled).toBe(false);
    expect(tab("A").closest(".opacity-40")).toBeNull();
  });

  it("keeps only what the musician changed, so the leader's key still reaches them", async () => {
    const at = { setId: "song", slideId: "c" };
    const inKey = (key: string) => ({ ...song, chords: { ...song.chords!, key } });
    follow([song], at);
    await pick("Capo", "2 · F shapes");
    act(() => tab("numbers").click());
    act(() => tab("letters").click());
    expect(JSON.parse(localStorage.getItem("phyto-band-songs-2")!)).toEqual({
      song: { capo: 2, at: expect.any(Number) },
    });
    // The leader moves the song from G to A: the key and chords follow, and
    // the capo stays the musician's (A with a capo on 2: G shapes, D reads C).
    reload(<PhoneViewer sets={[inKey("A")]} live={at} prefsScope="band" />);
    expect(tab("A")).toBeDefined();
    expect(host.querySelector('button[aria-label="Capo"]')?.textContent).toBe("2");
    expect(live()).toMatch(/^C/);
    // A key the musician picks is theirs, and picking the song's own again
    // hands it back, so the next change from the leader reaches them.
    await pick("A", "B");
    expect(tab("B")).toBeDefined();
    show(<PhoneViewer sets={[inKey("C")]} live={at} prefsScope="band" />);
    expect(tab("B")).toBeDefined();
    // The menu marks the song's own key.
    await pick("B", "C · song");
    show(<PhoneViewer sets={[inKey("D")]} live={at} prefsScope="band" />);
    expect(tab("D")).toBeDefined();
    await pick("Capo", "None");
    expect(localStorage.getItem("phyto-band-songs-2")).toBe("{}");
  });

  describe("the leader's key and capo", () => {
    const at = { setId: "song", slideId: "v1" };
    const band = (lead: Record<string, { key?: string; capo?: number }>) =>
      show(<PhoneViewer sets={[song]} live={at} prefsScope="band" leadBySet={lead} />);
    const capo = () => host.querySelector('button[aria-label="Capo"]')?.textContent;
    const saved = () => JSON.parse(localStorage.getItem("phyto-band-songs-2") ?? "{}");

    it("starts each song on them, and follows them as the leader changes them", () => {
      band({ song: { key: "A", capo: 2 } });
      expect(tab("A")).toBeDefined();
      expect(capo()).toBe("2");
      // A with a capo on 2: G shapes, so the G chord reads G.
      expect(live()).toMatch(/^G/);
      band({ song: { key: "C" } });
      expect(tab("C")).toBeDefined();
      expect(capo()).toBe("None");
      expect(tab("Reset")).toBeUndefined();
    });

    it("keeps a musician's own key and capo, until they Reset after asking", async () => {
      band({ song: { key: "A", capo: 2 } });
      await pick("A", "B");
      await pick("Capo", "None");
      expect(saved().song).toMatchObject({ key: "B", capo: 0 });
      band({ song: { key: "C", capo: 3 } });
      expect(tab("B")).toBeDefined();
      expect(capo()).toBe("None");
      // Reset asks first; Cancel leaves it.
      act(() => tab("Reset").click());
      const dialog = () => document.querySelector('[role="alertdialog"]');
      expect(dialog()?.textContent).toContain("the leader's C, capo 3");
      const inDialog = (t: string) =>
        [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === t)!;
      act(() => inDialog("Cancel").click());
      expect(tab("B")).toBeDefined();
      act(() => tab("Reset").click());
      act(() => inDialog("Reset").click());
      expect(tab("C")).toBeDefined();
      expect(capo()).toBe("3");
      expect(tab("Reset")).toBeUndefined();
      expect(saved().song).toBeUndefined();
    });

    it("brings back a musician's no-capo after a reload, while the leader plays with one", async () => {
      band({ song: { capo: 2 } });
      await pick("Capo", "None");
      reload(
        <PhoneViewer sets={[song]} live={at} prefsScope="band" leadBySet={{ song: { capo: 2 } }} />,
      );
      expect(capo()).toBe("None");
    });

    it("says what comes next on the leader's key and capo", () => {
      show(
        <PhoneViewer
          sets={[passage, song]}
          live={{ setId: "ps", slideId: "j16" }}
          prefsScope="band"
          leadBySet={{ song: { key: "D", capo: 2 } }}
        />,
      );
      expect(host.textContent).toContain("Next · Key D · Capo 2Amazing Grace");
    });

    it("in the leader's own band view, sets them for everyone and keeps nothing here", async () => {
      const onLeadChange = vi.fn();
      const leader = (lead: Record<string, { key?: string; capo?: number }>) =>
        follow([song], at, { onPick: () => {}, leadBySet: lead, onLeadChange });
      leader({ song: { capo: 2 } });
      await pick("G", "A");
      expect(onLeadChange).toHaveBeenLastCalledWith({ song: { key: "A", capo: 2 } });
      // Still the leader's (the parent hasn't changed it yet), not a pick of its own.
      expect(tab("G")).toBeDefined();
      await pick("Capo", "None");
      expect(onLeadChange).toHaveBeenLastCalledWith({});
      leader({ song: { key: "A", capo: 2 } });
      expect(tab("A")).toBeDefined();
      expect(capo()).toBe("2");
      expect(localStorage.getItem("phyto-band-songs-2")).toBeNull();
    });

    it("lets the leader Reset a song to its own key with no capo, after asking", async () => {
      const onLeadChange = vi.fn();
      const leader = (lead: Record<string, { key?: string; capo?: number }>) =>
        follow([song], at, { onPick: () => {}, leadBySet: lead, onLeadChange });
      leader({});
      expect(tab("Reset")).toBeUndefined();
      leader({ song: { key: "A", capo: 2 }, other: { key: "D" } });
      act(() => tab("Reset").click());
      const dialog = () => document.querySelector('[role="alertdialog"]');
      expect(dialog()?.textContent).toContain("Back to the song's own key?");
      expect(dialog()?.textContent).toContain("its own G, no capo, for everyone following");
      const inDialog = (t: string) =>
        [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === t)!;
      act(() => inDialog("Cancel").click());
      expect(onLeadChange).not.toHaveBeenCalled();
      act(() => tab("Reset").click());
      act(() => inDialog("Reset").click());
      // Only this song goes back; the others keep the leader's choice.
      expect(onLeadChange).toHaveBeenLastCalledWith({ other: { key: "D" } });
    });

    it("marks the song's own key in the Key menu", async () => {
      band({ song: { key: "A" } });
      await act(async () => {
        tab("A").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      const items = [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent);
      expect(items).toContain("G · song");
      expect(items).toContain("A");
      expect(items.filter((t) => t?.endsWith("· song"))).toHaveLength(1);
    });
  });

  it("brings back a musician's languages, and lets go of ones the song lost", () => {
    follow([multilang], { setId: "ml", slideId: "m1" });
    act(() => host.querySelector<HTMLElement>('button[aria-pressed="false"]')!.click());
    reload(
      <PhoneViewer sets={[multilang]} live={{ setId: "ml", slideId: "m1" }} prefsScope="band" />,
    );
    expect(live()).toContain("Señor");
    expect(live()).toContain("Oh Lord");
    // The leader took Spanish out and the musician had only chosen it.
    localStorage.setItem("phyto-band-songs-2", JSON.stringify({ ml: { langs: ["es"], at: 1 } }));
    const english = { ...multilang, langs: ["en"] };
    reload(
      <PhoneViewer sets={[english]} live={{ setId: "ml", slideId: "m1" }} prefsScope="band" />,
    );
    expect(live()).toContain("Oh Lord");
  });

  it("keeps nothing for the gathering link", async () => {
    const link = (
      <PhoneViewer
        sets={[song]}
        prefs={{ isDark: true, fontSize: 1, fontFamily: "sans", showChords: true }}
      />
    );
    show(link);
    await pick("G", "A");
    expect(tab("A")).toBeDefined();
    expect(localStorage.getItem("phyto-band-songs-2")).toBeNull();
    reload(link);
    expect(tab("G")).toBeDefined();
    expect(tab("A")).toBeUndefined();
  });

  it("shows chords by default and keeps the band's choices apart from the link's", () => {
    follow([song], { setId: "song", slideId: "v1" });
    expect(localStorage.getItem("phyto-band-chords")).toBe("true");
    expect(localStorage.getItem("phyto-viewer-chords")).toBeNull();
  });

  it("the leader's tap puts a slide live; the band's page has nothing to tap", () => {
    const onPick = vi.fn();
    const at = (setId: string, slideId: string) => ({ setId, slideId });
    const taps = () => [...host.querySelectorAll('[role="button"]')] as HTMLElement[];
    follow([passage], at("ps", "j16"));
    expect(taps()).toEqual([]);

    follow([passage], at("ps", "j16"), { onPick });
    act(() => taps()[1].click());
    expect(onPick).toHaveBeenLastCalledWith("ps", "j17", 0);
    follow([message], at("msg", "p1"), { onPick });
    act(() => taps().at(-1)!.click());
    expect(onPick).toHaveBeenLastCalledWith("msg", "i1", 0);
    follow([media], at("media", "pic"), { onPick });
    act(() => taps()[1].click());
    expect(onPick).toHaveBeenLastCalledWith("media", "yt", 0);
  });
});
