import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

import { BandEntry } from "../updates-release";

// The band's Updates note: placeholder copy until it ships.
describe("the band's Updates entry", () => {
  it("lists the band, the presenter, the pedal and chords, with no date yet", () => {
    const html = renderToStaticMarkup(<BandEntry />);
    for (const heading of ["Coming soon", "Band", "Presenter View", "Foot Pedal", "Chords"]) {
      expect(html).toContain(heading);
    }
    expect(html).toContain("Back to live");
  });
});
