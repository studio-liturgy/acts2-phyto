import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShareGatheringDialog } from "../ShareGatheringDialog";
import { BandView, BandViewFrame } from "../BandView";
import { gatheringRun, runIndex, stepRun } from "@/lib/remote-run";
import { useGatheringSections, useLibrary, useLive } from "@/lib/store";
import type { Set as PhytoSet } from "@/lib/types";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => {} }));

// The band on the desktop presenter: the Go live dialog's band switch and
// its Gathering / Band tabs, and the Band view (a preview only while the
// band is off).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const tap = (el: Element) => act(() => (el as HTMLElement).click());
const body = () => document.body;
const tabs = () =>
  Array.from(body().querySelectorAll('[role="tab"]')).map(
    (t) => `${t.textContent}${t.getAttribute("aria-selected") === "true" ? "*" : ""}`,
  );
const links = () => Array.from(body().querySelectorAll("span.truncate")).map((s) => s.textContent);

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
  // The QR codes draw on a canvas, which jsdom doesn't have.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the Go live dialog: the band", () => {
  const dialog = (band: { on: boolean } | undefined, openOnBand = false) =>
    act(() =>
      root.render(
        <ShareGatheringDialog
          open
          onOpenChange={() => {}}
          showPreview={false}
          gatheringId="g1"
          shareUrl="https://phyto.live/g/my-church"
          gatheringName="Sunday"
          isLive
          step="share"
          openOnBand={openOnBand}
          band={
            band && {
              control: <button aria-label="Band switch">switch</button>,
              on: band.on,
              url: "https://phyto.live/band/my-church",
            }
          }
        />,
      ),
    );

  it("shows the band switch above the QR code, with no tabs while the band is off", () => {
    dialog({ on: false });
    expect(body().querySelector('[aria-label="Band switch"]')).not.toBeNull();
    expect(tabs()).toEqual([]);
    expect(links()).toEqual(["https://phyto.live/g/my-church"]);
  });

  it("once the band is on: Gathering and Band tabs, the band's link on its own tab", () => {
    dialog({ on: true });
    expect(tabs()).toEqual(["Gathering*", "Band"]);
    tap(Array.from(body().querySelectorAll('[role="tab"]'))[1]!);
    expect(tabs()).toEqual(["Gathering", "Band*"]);
    expect(links()).toEqual(["https://phyto.live/band/my-church"]);
    expect(body().querySelector('[aria-label="Copy band link"]')).not.toBeNull();
    // No customizing the band link: it's the gathering link's, under /band/.
    expect(body().textContent).not.toContain("Customize link");
  });

  it("the header's share button opens it on the band's tab, or the gathering's while off", () => {
    dialog({ on: true }, true);
    expect(tabs()).toEqual(["Gathering", "Band*"]);
    act(() => root.unmount());
    root = createRoot(host);
    dialog({ on: false }, true);
    expect(links()).toEqual(["https://phyto.live/g/my-church"]);
  });

  it("turned off while on the band's tab, it goes back to the gathering's link", () => {
    dialog({ on: true }, true);
    dialog({ on: false }, true);
    expect(tabs()).toEqual([]);
    expect(links()).toEqual(["https://phyto.live/g/my-church"]);
  });

  it("has no band at all before going live", () => {
    dialog(undefined);
    expect(body().querySelector('[aria-label="Band switch"]')).toBeNull();
    expect(tabs()).toEqual([]);
  });
});

describe("the presenter's Band view", () => {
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
  const NONE = {};
  const show = (previewOnly: boolean) => {
    const sets = { s: song };
    const run = gatheringRun(["s"], sets, NONE, NONE);
    const at = runIndex(run, useLive.getState());
    act(() =>
      root.render(
        <BandViewFrame previewOnly={previewOnly}>
          <BandView
            gatheringId="g1"
            setIds={["s"]}
            run={run}
            liveAt={at}
            arranged={NONE}
            hidden={NONE}
            go={(p) => p && useLive.getState().go(p.setId, p.slideId, p.occ)}
            prev={stepRun(run, at, -1)}
            next={stepRun(run, at, 1)}
            slug="my-church"
          />
        </BandViewFrame>,
      ),
    );
  };
  beforeEach(() => {
    useLibrary.setState({ sets: { s: song } });
    useLive.getState().setLive({ setId: null, slideId: null, blackout: false, clear: false });
  });

  it("while the band is off: a preview, out of reach, with the reason", () => {
    show(true);
    const inner = host.querySelector("[inert]");
    expect(inner).not.toBeNull();
    expect(inner!.querySelector('[aria-label="Next slide"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="band-preview-cover"]')).not.toBeNull();
  });

  it("its key and capo are the leader's: kept for the gathering and saved", async () => {
    const push = vi.fn(async () => {});
    const original = useLibrary.getState().pushLeadChords;
    useLibrary.setState({ pushLeadChords: push });
    useLive.getState().go("s", "s1");
    show(false);
    const key = [...host.querySelectorAll<HTMLElement>("button")].find(
      (b) => b.textContent === "G",
    )!;
    await act(async () => {
      key.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const a = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (m) => m.textContent === "A",
    )!;
    await act(async () => a.click());
    expect(useGatheringSections.getState().lead.g1).toEqual({ s: { key: "A" } });
    expect(push).toHaveBeenCalledWith("g1", { s: { key: "A" } });
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "A")).toBe(true);
    useGatheringSections.getState().setLead("g1", {});
    useLibrary.setState({ pushLeadChords: original });
  });

  it("while the band is on: no cover, and it drives the slides", () => {
    show(false);
    expect(host.querySelector("[inert]")).toBeNull();
    expect(host.querySelector('[data-testid="band-preview-cover"]')).toBeNull();
    tap(host.querySelector('[aria-label="Next slide"]')!);
    expect(useLive.getState().slideId).toBe("s1");
    show(false);
    tap(host.querySelector('[aria-label="Next slide"]')!);
    expect(useLive.getState().slideId).toBe("s2");
    // A screen is there on the desktop: Clear stays.
    expect(host.textContent).toContain("Clear");
  });
});
