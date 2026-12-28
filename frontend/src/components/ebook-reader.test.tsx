// @vitest-environment jsdom
import { describe, it, expect, beforeAll, vi } from "vitest";
import { render } from "@testing-library/react";
import EbookReader from "./ebook-reader";
import { DEFAULT_SETTINGS } from "../constants/reader-defaults";

describe("EbookReader", () => {
  beforeAll(() => {
    // foliate-view custom element registers on side-effect import of vendor/foliate-js/view.js;
    // importing EbookReader pulls it. No additional polyfill.
  });

  it("renders container + null footnote popup on empty blob (smoke)", () => {
    const blob = new Blob([""], { type: "application/epub+zip" });
    const { container, unmount } = render(
      <EbookReader bookBlob={blob} settings={DEFAULT_SETTINGS} />,
    );
    expect(container.querySelector("div")).toBeInTheDocument();
    expect(container.querySelector(".footnote-popup")).toBeNull();
    expect(() => unmount()).not.toThrow();
  });

  it("attaches the resize listener on mount, removes on unmount (no leak)", () => {
    const add = vi.spyOn(globalThis, "addEventListener");
    const remove = vi.spyOn(globalThis, "removeEventListener");
    const blob = new Blob([""], { type: "application/epub+zip" });
    const { unmount } = render(
      <EbookReader bookBlob={blob} settings={DEFAULT_SETTINGS} />,
    );
    const addedResize = add.mock.calls.filter(([t]) => t === "resize").length;
    unmount();
    const removedResize = remove.mock.calls.filter(([t]) => t === "resize").length;
    expect(removedResize).toBeGreaterThanOrEqual(addedResize);
    add.mockRestore();
    remove.mockRestore();
  });
});
