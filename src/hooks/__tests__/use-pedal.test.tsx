import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { usePedal } from "../use-pedal";
import type { PedalAction, PedalVideo } from "@/lib/pedal";

// The hook the phone remote and the desktop presenter both drive the live
// slide with: real key events in, actions out.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let actions: PedalAction[];
let video: PedalVideo | null;

function Harness({ enabled = true }: { enabled?: boolean }) {
  usePedal((a) => actions.push(a), { enabled, video: () => video });
  return (
    <div>
      <textarea data-testid="text" />
      <div role="dialog">
        <button data-testid="dialog-button">Save</button>
      </div>
    </div>
  );
}

function press(key: string, target: EventTarget = window, init: KeyboardEventInit = {}) {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(e);
  });
  return e;
}

beforeEach(() => {
  actions = [];
  video = null;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<Harness />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("usePedal", () => {
  it("steps on every pedal mode and stops the page scrolling", () => {
    const e = press("PageDown");
    press("ArrowUp");
    press(" ");
    expect(actions).toEqual([{ step: 1 }, { step: -1 }, { step: 1 }]);
    expect(e.defaultPrevented).toBe(true);
  });

  it("plays a live video before moving on", () => {
    video = "paused";
    press("PageDown");
    video = "playing";
    press("PageDown");
    expect(actions).toEqual([{ video: "play" }, { step: 1 }]);
  });

  it("leaves typing and open dialogs (Quick Edit) alone", () => {
    press("ArrowDown", host.querySelector('[data-testid="text"]')!);
    press(" ", host.querySelector('[data-testid="dialog-button"]')!);
    expect(actions).toEqual([]);
  });

  it("ignores held keys and keys something else already handled", () => {
    press("PageDown", window, { repeat: true });
    const e = new KeyboardEvent("keydown", { key: "PageDown", cancelable: true });
    e.preventDefault();
    act(() => {
      window.dispatchEvent(e);
    });
    expect(actions).toEqual([]);
  });

  it("does nothing while disabled", () => {
    act(() => root.render(<Harness enabled={false} />));
    press("PageDown");
    expect(actions).toEqual([]);
  });
});
