import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BandControls, BandSwitch } from "../BandControls";
import { useRemote } from "@/lib/remote-client";

// The band switch: the same one in the presenter's header, its share dialog
// and the phone remote.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const setBand = vi.fn();
const original = useRemote.getState();

beforeEach(() => {
  setBand.mockReset();
  useRemote.setState({ setBand, online: true, band: { on: false, n: 0 } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useRemote.setState(original);
});

const toggles = () => [...host.querySelectorAll<HTMLButtonElement>('[role="switch"]')];

describe("BandSwitch", () => {
  it("asks the room to turn the band on, then off", () => {
    act(() => root.render(<BandSwitch />));
    act(() => toggles()[0].click());
    expect(setBand).toHaveBeenLastCalledWith(true);
    act(() => useRemote.setState({ band: { on: true, n: 2 } }));
    expect(host.textContent).toContain("2 connected");
    act(() => toggles()[0].click());
    expect(setBand).toHaveBeenLastCalledWith(false);
  });

  it("shows the same state wherever it is", () => {
    act(() =>
      root.render(
        <>
          <BandSwitch />
          <BandControls slug="my-church" />
        </>,
      ),
    );
    expect(host.textContent).not.toContain("Band link");
    act(() => useRemote.setState({ band: { on: true, n: 1 } }));
    expect(toggles().map((t) => t.getAttribute("aria-checked"))).toEqual(["true", "true"]);
    expect(host.textContent).toContain("Band link");
  });

  it("can't be turned while out of the room", () => {
    useRemote.setState({ online: false });
    act(() => root.render(<BandSwitch />));
    expect(toggles()[0].disabled).toBe(true);
  });

  it("before going live, offers to go live instead", () => {
    useRemote.setState({ online: false });
    const goLive = vi.fn();
    act(() => root.render(<BandSwitch onGoLive={goLive} />));
    act(() => toggles()[0].click());
    expect(goLive).toHaveBeenCalledOnce();
    expect(setBand).not.toHaveBeenCalled();
  });

  it("keeps no focus after a click, so a pedal's Space can't turn it", () => {
    act(() => root.render(<BandSwitch />));
    toggles()[0].focus();
    act(() => {
      toggles()[0].dispatchEvent(new Event("pointerup", { bubbles: true }));
    });
    expect(document.activeElement).toBe(document.body);
  });
});
