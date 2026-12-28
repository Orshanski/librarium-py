// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { useRef } from "react";
import type { RefObject } from "react";
import { render, waitFor, act } from "@testing-library/react";
import { useEbookReaderInstance, type EbookReaderInstanceConfig } from "./useEbookReaderInstance";
import { useFootnoteState } from "./useFootnoteState";
import { useReaderFooter } from "./useReaderFooter";
import type { ReaderSettings } from "../types/reader-settings";
import type { ReaderViewElement } from "../types/reader-foliate";
import type { ReaderCallbacks, ReaderNavigationRequest } from "../types/reader-handle";
import { DEFAULT_DESKTOP_TAP_ZONES } from "../constants/reader-defaults";
import "../vendor/foliate-js/view.js";

function makeSettings(): ReaderSettings {
  return {
    fontSize: 16,
    lineSpacing: 1.5,
    fontFamily: "serif",
    flow: "paginated",
    theme: "dark",
    hyphenate: false,
    justify: false,
    desktopTapZones: DEFAULT_DESKTOP_TAP_ZONES,
    pdfTapZones: DEFAULT_DESKTOP_TAP_ZONES,
  };
}

function makeConfig(): EbookReaderInstanceConfig {
  return {
    maxInlineSize: "1000px",
    gap: "5%",
    margin: undefined,
    maxBlockSize: undefined,
    showFooter: true,
    isMobile: false,
  };
}

/**
 * Test host that builds all 11 hook params via real React refs and child hooks
 * (useFootnoteState, useReaderFooter), then mounts the foliate-view into its own
 * container <div>. Mirrors the production wiring in ebook-reader.tsx.
 *
 * `viewRef` is accepted from the outside so tests can inspect `viewRef.current`
 * directly after render/unmount.
 */
function TestHost({ blob, viewRef, callbacks, initialPosition = null }: {
  blob: Blob;
  viewRef: RefObject<ReaderViewElement | null>;
  callbacks?: ReaderCallbacks;
  initialPosition?: string | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const performNavigationRef = useRef<(request: ReaderNavigationRequest) => Promise<void>>(async () => {});
  const callbacksRef = useRef<ReaderCallbacks | undefined>(callbacks);
  const onCenterTapRef = useRef<(() => void) | undefined>(undefined);
  const settingsRef = useRef<ReaderSettings>(makeSettings());
  const configRef = useRef<EbookReaderInstanceConfig>(makeConfig());
  const footnote = useFootnoteState();
  const footer = useReaderFooter(containerRef, settingsRef, configRef);

  useEbookReaderInstance({
    bookBlob: blob,
    initialPosition,
    containerRef,
    viewRef,
    performNavigationRef,
    callbacksRef,
    onCenterTapRef,
    settingsRef,
    configRef,
    footnote,
    footer,
  });

  return <div ref={containerRef} data-testid="container" />;
}

/**
 * Variant whose containerRef is a manually-constructed ref object with .current = null.
 * Forces the defensive short-circuit branch (`if (!container || !bookBlob) return;`)
 * without otherwise differing from TestHost.
 */
function TestHostNullContainer({ blob, containerRef, viewRef }: {
  blob: Blob;
  containerRef: RefObject<HTMLDivElement | null>;
  viewRef: RefObject<ReaderViewElement | null>;
}) {
  const performNavigationRef = useRef<(request: ReaderNavigationRequest) => Promise<void>>(async () => {});
  const callbacksRef = useRef<ReaderCallbacks | undefined>(undefined);
  const onCenterTapRef = useRef<(() => void) | undefined>(undefined);
  const settingsRef = useRef<ReaderSettings>(makeSettings());
  const configRef = useRef<EbookReaderInstanceConfig>(makeConfig());
  const footnote = useFootnoteState();
  const internalFooterContainer = useRef<HTMLDivElement>(null);
  const footer = useReaderFooter(internalFooterContainer, settingsRef, configRef);

  useEbookReaderInstance({
    bookBlob: blob,
    initialPosition: null,
    containerRef,
    viewRef,
    performNavigationRef,
    callbacksRef,
    onCenterTapRef,
    settingsRef,
    configRef,
    footnote,
    footer,
  });

  return null;
}

describe("useEbookReaderInstance", () => {
  it("mounts foliate-view into containerRef on render and removes it on unmount", () => {
    const blob = new Blob([""], { type: "application/epub+zip" });
    const viewRef: RefObject<ReaderViewElement | null> = { current: null };
    const { container, unmount } = render(<TestHost blob={blob} viewRef={viewRef} />);

    expect(container.querySelector("foliate-view")).not.toBeNull();
    expect(viewRef.current).not.toBeNull();

    unmount();

    expect(container.querySelector("foliate-view")).toBeNull();
    expect(viewRef.current).toBeNull();
  });

  it("attaches resize and pagehide listeners on mount and removes them on unmount", () => {
    const add = vi.spyOn(globalThis, "addEventListener");
    const remove = vi.spyOn(globalThis, "removeEventListener");
    const blob = new Blob([""], { type: "application/epub+zip" });
    const viewRef: RefObject<ReaderViewElement | null> = { current: null };

    const { unmount } = render(<TestHost blob={blob} viewRef={viewRef} />);

    const addedResize = add.mock.calls.filter(([t]) => t === "resize").length;
    const addedPagehide = add.mock.calls.filter(([t]) => t === "pagehide").length;
    expect(addedResize).toBeGreaterThanOrEqual(1);
    expect(addedPagehide).toBeGreaterThanOrEqual(1);

    unmount();

    const removedResize = remove.mock.calls.filter(([t]) => t === "resize").length;
    const removedPagehide = remove.mock.calls.filter(([t]) => t === "pagehide").length;
    expect(removedResize).toBeGreaterThanOrEqual(addedResize);
    expect(removedPagehide).toBeGreaterThanOrEqual(addedPagehide);

    add.mockRestore();
    remove.mockRestore();
  });

  it("defensively short-circuits when containerRef.current is null", () => {
    const nullContainerRef: RefObject<HTMLDivElement | null> = { current: null };
    const viewRef: RefObject<ReaderViewElement | null> = { current: null };
    const blob = new Blob([""], { type: "application/epub+zip" });
    const { container } = render(
      <TestHostNullContainer blob={blob} containerRef={nullContainerRef} viewRef={viewRef} />,
    );

    // No foliate-view appended anywhere; viewRef stays null.
    expect(container.querySelector("foliate-view")).toBeNull();
    expect(viewRef.current).toBeNull();
  });

  // bcsy: обложка и титул — обычное место чтения, стража isCover/isOpening больше нет.
  it("persists cover location on pagehide", () => {
    const onSavePosition = vi.fn();
    const blob = new Blob([""], { type: "application/epub+zip" });
    const viewRef: RefObject<ReaderViewElement | null> = { current: null };

    const { unmount } = render(
      <TestHost blob={blob} viewRef={viewRef} callbacks={{ onSavePosition }} />,
    );

    if (viewRef.current) {
      viewRef.current.lastLocation = { cfi: "__cover__", fraction: 0, isCover: true };
    }
    globalThis.dispatchEvent(new Event("pagehide"));

    expect(onSavePosition).toHaveBeenCalledWith("__cover__", 0);
    unmount();
  });

  it("persists opening frontmatter location on pagehide", () => {
    const onSavePosition = vi.fn();
    const blob = new Blob([""], { type: "application/epub+zip" });
    const viewRef: RefObject<ReaderViewElement | null> = { current: null };

    const { unmount } = render(
      <TestHost blob={blob} viewRef={viewRef} callbacks={{ onSavePosition }} />,
    );

    if (viewRef.current) {
      viewRef.current.lastLocation = { cfi: "/6/2", fraction: 0, isCover: false, isOpening: true };
    }
    globalThis.dispatchEvent(new Event("pagehide"));

    expect(onSavePosition).toHaveBeenCalledWith("/6/2", 0);
    unmount();
  });

  describe("первичный переход при открытии (bcsy)", () => {
    // Открытие подменяется: настоящий разбор пустого файла в jsdom невозможен, а нужен только
    // порядок «открыли → перешли → записали позицию».
    function stubOpen() {
      const proto = customElements.get("foliate-view")!.prototype as ReaderViewElement;
      const openSpy = vi.spyOn(proto, "open").mockImplementation(async function (this: ReaderViewElement) {
        this.book = { sections: [], resolveHref: () => null };
        this.renderer = { setAttribute: () => {} };
      });
      // Место — от цели перехода, как в бою: 0 → обложка, адрес → он же.
      const goToSpy = vi.spyOn(proto, "goTo").mockImplementation(async function (this: ReaderViewElement, target) {
        this.lastLocation = target === 0
          ? { cfi: "__cover__", fraction: 0, isCover: true }
          : { cfi: String(target), fraction: 0.4, isCover: false };
      });
      return { openSpy, goToSpy };
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("без сохранённой позиции открытие пишет позицию обложки", async () => {
      const { goToSpy } = stubOpen();
      const onSavePosition = vi.fn();
      const viewRef: RefObject<ReaderViewElement | null> = { current: null };

      const { unmount } = render(
        <TestHost blob={new Blob([""])} viewRef={viewRef} callbacks={{ onSavePosition }} initialPosition={null} />,
      );

      await waitFor(() => expect(goToSpy).toHaveBeenCalledWith(0));
      await waitFor(() => expect(onSavePosition).toHaveBeenCalledWith("__cover__", 0));
      unmount();
    });

    it("файл не открылся — сообщает странице, но не после закрытия читалки", async () => {
      const broken = new Error("File type not supported");
      const { openSpy } = stubOpen();
      openSpy.mockRejectedValue(broken);
      const onOpenFailed = vi.fn();
      const viewRef: RefObject<ReaderViewElement | null> = { current: null };
      const show = () => render(<TestHost blob={new Blob([""])} viewRef={viewRef} callbacks={{ onOpenFailed }} />);

      const { unmount } = show();
      await waitFor(() => expect(onOpenFailed).toHaveBeenCalledWith(broken));
      unmount();

      onOpenFailed.mockClear();
      show().unmount();
      await act(async () => {});
      expect(onOpenFailed).not.toHaveBeenCalled();
    });

    // Зелёный и до правки; ловит неполную версию, сделавшую пишущим и переход к известной позиции.
    it("с сохранённой позицией открытие её не перезаписывает", async () => {
      const { goToSpy } = stubOpen();
      const onSavePosition = vi.fn();
      const viewRef: RefObject<ReaderViewElement | null> = { current: null };

      const { unmount } = render(
        <TestHost blob={new Blob([""])} viewRef={viewRef} callbacks={{ onSavePosition }} initialPosition="/6/4" />,
      );

      await waitFor(() => expect(goToSpy).toHaveBeenCalledWith("/6/4"));
      await act(async () => {});
      expect(onSavePosition).not.toHaveBeenCalled();
      unmount();
    });
  });
});
