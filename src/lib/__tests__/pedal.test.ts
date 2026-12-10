import { describe, expect, it } from "vitest";
import { isInDialog, isTypingTarget, pedalAction, pedalStep, pedalVideo } from "../pedal";

describe("pedalStep", () => {
  it("reads every mode a page-turning pedal can be switched to", () => {
    // Page Down / Up, Down / Up arrow, Right / Left arrow.
    expect(pedalStep({ key: "PageDown" })).toBe(1);
    expect(pedalStep({ key: "PageUp" })).toBe(-1);
    expect(pedalStep({ key: "ArrowDown" })).toBe(1);
    expect(pedalStep({ key: "ArrowUp" })).toBe(-1);
    expect(pedalStep({ key: "ArrowRight" })).toBe(1);
    expect(pedalStep({ key: "ArrowLeft" })).toBe(-1);
  });

  it("takes Space as Next, the way a presentation clicker sends it", () => {
    expect(pedalStep({ key: " " })).toBe(1);
  });

  it("ignores other keys", () => {
    expect(pedalStep({ key: "Enter" })).toBeNull();
    expect(pedalStep({ key: "a" })).toBeNull();
    expect(pedalStep({ key: "Escape" })).toBeNull();
  });

  it("leaves shortcuts with a modifier alone", () => {
    expect(pedalStep({ key: "ArrowRight", metaKey: true })).toBeNull();
    expect(pedalStep({ key: "ArrowLeft", ctrlKey: true })).toBeNull();
    expect(pedalStep({ key: "PageDown", altKey: true })).toBeNull();
  });

  it("doesn't race through a song while a pedal is held down", () => {
    expect(pedalStep({ key: "PageDown", repeat: true })).toBeNull();
  });

  it("leaves typing alone", () => {
    const box = document.createElement("textarea");
    expect(pedalStep({ key: " ", target: box })).toBeNull();
    expect(pedalStep({ key: "ArrowLeft", target: document.createElement("input") })).toBeNull();
  });
});

describe("isTypingTarget", () => {
  it("is true for text boxes and editable areas", () => {
    expect(isTypingTarget(document.createElement("textarea"))).toBe(true);
    expect(isTypingTarget(document.createElement("input"))).toBe(true);
    expect(isTypingTarget(document.createElement("select"))).toBe(true);
    const div = document.createElement("div");
    div.contentEditable = "true";
    // jsdom doesn't compute isContentEditable, so stand it in.
    Object.defineProperty(div, "isContentEditable", { value: true });
    expect(isTypingTarget(div)).toBe(true);
  });

  it("is false for buttons, checkboxes and the page itself", () => {
    expect(isTypingTarget(document.createElement("button"))).toBe(false);
    const check = document.createElement("input");
    check.type = "checkbox";
    expect(isTypingTarget(check)).toBe(false);
    expect(isTypingTarget(document.body)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(window)).toBe(false);
  });
});

describe("isInDialog", () => {
  it("is true inside an open dialog, such as Quick Edit", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const button = document.createElement("button");
    dialog.appendChild(button);
    document.body.appendChild(dialog);
    expect(isInDialog(button)).toBe(true);
    expect(pedalStep({ key: "PageDown", target: button })).toBeNull();
    expect(isInDialog(document.body)).toBe(false);
    dialog.remove();
  });
});

describe("pedalVideo", () => {
  it("is null unless the live slide is a video", () => {
    expect(pedalVideo("lyrics", true, false)).toBeNull();
    expect(pedalVideo(undefined, false, false)).toBeNull();
    expect(pedalVideo("video", false, false)).toBe("paused");
    expect(pedalVideo("video", true, false)).toBe("playing");
    expect(pedalVideo("video", true, true)).toBe("ended");
  });
});

describe("pedalAction", () => {
  it("steps when the live slide isn't a video", () => {
    expect(pedalAction({ key: "PageDown" })).toEqual({ step: 1 });
    expect(pedalAction({ key: "PageUp" })).toEqual({ step: -1 });
    expect(pedalAction({ key: "a" })).toBeNull();
  });

  it("plays a paused video first, from every pedal mode", () => {
    for (const key of ["PageDown", "ArrowDown", "ArrowRight", " "]) {
      expect(pedalAction({ key }, "paused")).toEqual({ video: "play" });
    }
  });

  it("moves on while the video plays, except Space, which pauses it", () => {
    expect(pedalAction({ key: "PageDown" }, "playing")).toEqual({ step: 1 });
    expect(pedalAction({ key: "ArrowRight" }, "playing")).toEqual({ step: 1 });
    expect(pedalAction({ key: " " }, "playing")).toEqual({ video: "pause" });
  });

  it("moves on once the video has ended", () => {
    expect(pedalAction({ key: "PageDown" }, "ended")).toEqual({ step: 1 });
    expect(pedalAction({ key: " " }, "ended")).toEqual({ step: 1 });
  });

  it("always steps back on Previous", () => {
    expect(pedalAction({ key: "PageUp" }, "paused")).toEqual({ step: -1 });
    expect(pedalAction({ key: "ArrowLeft" }, "playing")).toEqual({ step: -1 });
  });
});
