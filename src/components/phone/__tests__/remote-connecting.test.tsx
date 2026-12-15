import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRemote, type RemoteStatus } from "@/lib/remote-client";

// Remote before the room answers: a Connecting placeholder, so the screen
// link page never flashes up when a desktop presenter already shows the slides.

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  Navigate: () => null,
  useNavigate: () => () => {},
  useLocation: ({ select }: { select: (l: { pathname: string }) => unknown }) =>
    select({ pathname: "/present" }),
}));

const { DisconnectButton, RemoteView } = await import("../PhonePresent");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const stop = vi.fn();
const original = useRemote.getState().stop;
const at = (status: RemoteStatus) => {
  act(() => useRemote.setState({ status }));
  act(() => root.render(<RemoteView gatheringId="g1" slug="my-church" />));
};
const text = () => host.textContent ?? "";
const linkPage = () => text().includes("MY-CHURCH") || !!host.querySelector("canvas");

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  stop.mockReset();
  useRemote.setState({ stop });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useRemote.setState({ stop: original, status: "idle", presenters: 0 });
  vi.restoreAllMocks();
});

describe("phone remote: before the room answers", () => {
  it("shows Connecting, not the screen link, and Cancel stops", () => {
    at("connecting");
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Connecting");
    expect(linkPage()).toBe(false);
    const cancel = [...host.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!;
    act(() => cancel.click());
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("shows the screen link once the room says nothing shows the slides", () => {
    at("connecting");
    at("waiting");
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(linkPage()).toBe(true);
  });
});

describe("phone remote: Disconnect", () => {
  const ask = () => {
    act(() => root.render(<DisconnectButton />));
    const pill = [...host.querySelectorAll("button")].find((b) => b.textContent === "Disconnect")!;
    act(() => pill.click());
    return document.body.textContent ?? "";
  };

  it("says the screen keeps following a desktop presenter", () => {
    act(() => useRemote.setState({ presenters: 1 }));
    expect(ask()).toContain(
      "The screen keeps following the presenter on your computer. The gathering stays live.",
    );
    expect(document.body.textContent).not.toContain("goes black");
  });

  it("says the screen goes black with no desktop presenter", () => {
    act(() => useRemote.setState({ presenters: 0 }));
    expect(ask()).toContain(
      "The screen goes black until a remote connects again. The gathering stays live.",
    );
  });
});
