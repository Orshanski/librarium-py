// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import EbookReader from "./ebook-reader";
import { installFoliateLayout, makeTestBook, settle, type FoliateLayout } from "../test/foliate-layout";
import { DEFAULT_DESKTOP_TAP_ZONES } from "../constants/reader-defaults";
import type { ReaderSettings } from "../types/reader-settings";
import type { ReaderViewElement } from "../types/reader-foliate";

const SETTINGS: ReaderSettings = {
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

const FLOWS = ["paginated", "scrolled"] as const;

describe("место чтения: движение человека записано, перемещение движка — нет", () => {
  let layout: FoliateLayout;
  const onSavePosition = vi.fn();

  beforeEach(() => {
    layout = installFoliateLayout();
    onSavePosition.mockClear();
    const proto = customElements.get("foliate-view")!.prototype as ReaderViewElement;
    const open = proto.open as (book: unknown) => Promise<void>;
    vi.spyOn(proto, "open").mockImplementation(async function (this: ReaderViewElement) {
      await open.call(this, makeTestBook());
      (this.renderer as unknown as HTMLElement).addEventListener("load", layout.fill);
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function openReader(flow: ReaderSettings["flow"], initialPosition: string | null = "one#p7") {
    const onReady = vi.fn();
    const blob = new Blob([""]);
    const reader = (settings: ReaderSettings) => (
      <EbookReader
        bookBlob={blob}
        initialPosition={initialPosition}
        settings={settings}
        margin="0px"
        callbacks={{ onReady, onSavePosition }}
      />
    );
    const settings = { ...SETTINGS, flow };
    const { rerender } = render(reader(settings));
    await waitFor(() => expect(onReady).toHaveBeenCalled());
    return {
      change: (patch: Partial<ReaderSettings>) => act(async () => rerender(reader({ ...settings, ...patch }))),
    };
  }

  const press = (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key }));
  const clickLink = (html: string) => {
    layout.doc().getElementById("p8")!.innerHTML = html;
    layout.doc().querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  };
  const savedPlaces = () => onSavePosition.mock.calls.map(([cfi]) => cfi as string);

  describe("человек сдвинул страницу — одна запись", () => {
    it("прокрутка в «Скролле»", async () => {
      await openReader("scrolled");
      await settle();
      layout.scrollTo(1000);
      await settle();

      expect(savedPlaces()).toHaveLength(1);
    });

    it("палец в «Страницах»", async () => {
      await openReader("paginated");
      await layout.swipe(120, true);
      await settle();

      expect(layout.offset()).toBe(1200);
      expect(savedPlaces()).toHaveLength(1);
    });

    it("палец через границу раздела — место в новом разделе", async () => {
      await openReader("paginated", "one#p17");
      await layout.swipe(120, true);
      await settle();

      expect(savedPlaces()).toEqual([expect.stringMatching(/^epubcfi\(\/6\/4!/)]);
    });

    it.each(FLOWS)("ссылка внутри книги, %s", async (flow) => {
      await openReader(flow);
      clickLink('<a href="two#p9">дальше</a>');
      await settle();

      expect(savedPlaces()).toEqual([expect.stringMatching(/^epubcfi\(\/6\/4!/)]);
    });

    // Стрелка и открытие без места — зелёные и до правки. Ловят вторую запись: от пустой страницы
    // на границе раздела и от события прокрутки после шага; и открытие, переставшее записывать.
    it.each(FLOWS)("стрелка, %s", async (flow) => {
      await openReader(flow);
      press("ArrowRight");
      await settle();

      expect(savedPlaces()).toHaveLength(1);
    });

    it.each(FLOWS)("стрелка через границу раздела, %s", async (flow) => {
      await openReader(flow, "one#p17");
      press("ArrowRight");
      await settle();

      expect(savedPlaces()).toEqual([expect.stringMatching(/^epubcfi\(\/6\/4!/)]);
    });

    it.each(FLOWS)("открытие книги без места, %s", async (flow) => {
      await openReader(flow, null);
      await settle();

      expect(savedPlaces()).toHaveLength(1);
    });
  });

  // Кроме последнего, зелёные и до правки. Ловят запись на каждый relocate (byReader верен и для
  // anchor) и движок, принявший собственное перемещение за прокрутку человека.
  describe("страницу сдвинул движок — записи нет", () => {
    it.each(FLOWS)("открытие с места и пересчёт раскладки после готовности, %s", async (flow) => {
      await openReader(flow);
      const before = layout.offset();
      layout.relayout(200);
      await settle();

      expect(layout.offset()).toBeGreaterThan(before);
      expect(savedPlaces()).toEqual([]);
    });

    it.each(FLOWS)("поворот и размер окна, %s", async (flow) => {
      await openReader(flow);
      await settle();
      const before = layout.offset();
      globalThis.dispatchEvent(new Event("resize"));
      layout.relayout(200);
      await settle();

      expect(layout.offset()).toBeGreaterThan(before);
      expect(savedPlaces()).toEqual([]);
    });

    it.each(FLOWS)("догрузка картинок и шрифтов порциями, %s", async (flow) => {
      await openReader(flow);
      await settle();
      const before = layout.offset();
      for (const height of [120, 150, 150, 200]) {
        layout.relayout(height);
        await settle(100);
      }
      await settle();

      expect(layout.offset()).toBeGreaterThan(before);
      expect(savedPlaces()).toEqual([]);
    });

    it.each(FLOWS)("смена шрифта и настроек, %s", async (flow) => {
      const { change } = await openReader(flow);
      await settle();
      const before = layout.offset();
      await change({ fontSize: 32, lineSpacing: 2, theme: "light", justify: true });
      layout.relayout(200);
      await settle();

      expect(layout.offset()).toBeGreaterThan(before);
      expect(savedPlaces()).toEqual([]);
    });

    it.each([
      ["paginated", "scrolled", 700],
      ["scrolled", "paginated", 800],
    ] as const)("переключение %s → %s", async (from, to, offset) => {
      const { change } = await openReader(from);
      await settle();
      await change({ flow: to });
      await settle();

      expect(layout.offset()).toBe(offset);
      expect(savedPlaces()).toEqual([]);
    });

    it("палец отпустил, страница вернулась", async () => {
      await openReader("paginated");
      await layout.swipe(60, false);
      await settle();

      expect(savedPlaces()).toEqual([]);
    });

    it.each(FLOWS)("сноска открылась окошком, %s", async (flow) => {
      await openReader(flow);
      clickLink('<sup><a href="two#p9">1</a></sup>');
      await settle();

      expect(savedPlaces()).toEqual([]);
    });

    it("уход со страницы", async () => {
      await openReader("scrolled");
      globalThis.dispatchEvent(new Event("pagehide"));

      expect(savedPlaces()).toEqual([]);
    });
  });
});
