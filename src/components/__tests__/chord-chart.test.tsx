import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ChordChart } from "@/components/ChordChart";
import type { Set as PhytoSet } from "@/lib/types";

const song: PhytoSet = {
  id: "s1",
  name: "Amazing Grace",
  kind: "song",
  createdAt: 0,
  updatedAt: 0,
  chords: { key: "G", display: "letters" },
  slides: [
    { id: "v1", kind: "lyric", section: "Verse 1", lines: ["(G)Amazing grace"] },
    { id: "c", kind: "lyric", section: "Chorus", lines: ["(D)My chains are gone"] },
  ],
};

describe("ChordChart", () => {
  let host: HTMLDivElement;
  let root: Root;
  const show = (el: ReactElement) => act(() => root.render(el));
  const live = () => host.querySelector('[aria-current="true"]');

  beforeEach(() => {
    // jsdom lays nothing out and has no element scrolling: the chart's
    // follow-the-live-slide glide is a no-op here.
    Element.prototype.scrollTo ??= function () {} as typeof Element.prototype.scrollTo;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("shows every section with its chords, and marks the live slide", () => {
    show(<ChordChart set={song} liveSlideId="v1" />);
    expect(host.textContent).toContain("Verse 1");
    expect(host.textContent).toContain("Chorus");
    expect(live()?.textContent).toContain("Amazing");
    expect(live()?.textContent).toContain("G");

    // The slides move on: the chart follows.
    show(<ChordChart set={song} liveSlideId="c" />);
    expect(live()?.textContent).toContain("chains");
  });

  it("shows the chords in the viewer's own key", () => {
    show(<ChordChart set={song} liveSlideId="v1" chordKey="A" />);
    // G becomes A, D becomes E.
    expect(live()?.textContent).toContain("A");
    expect(host.textContent).toContain("E");
    expect(live()?.textContent).not.toContain("G");
  });

  it("puts a tapped slide live when it can", () => {
    const onPick = vi.fn();
    show(<ChordChart set={song} liveSlideId="v1" onPick={onPick} />);
    const chorus = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("chains"),
    );
    act(() => chorus!.click());
    expect(onPick).toHaveBeenCalledWith("c", 0);
  });

  it("marks nothing when the live slide is in another set", () => {
    show(<ChordChart set={song} liveSlideId="elsewhere" />);
    expect(live()).toBeNull();
  });
});
