// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installFoliateLayout, makeTestBook, settle, type FoliateLayout } from "@/test/foliate-layout";
// @ts-expect-error vendored Foliate JS has no TypeScript declarations.
import { Paginator } from "./paginator.js";

describe("foliate paginator lifecycle", () => {
  it("allows destroy before content is loaded", () => {
    const paginator = new Paginator();

    expect(() => paginator.destroy()).not.toThrow();
    expect(() => paginator.destroy()).not.toThrow();
  });
});

describe("причина перемещения в relocate", () => {
  let layout: FoliateLayout;
  let paginator: Paginator;
  let reasons: string[];

  beforeEach(() => {
    layout = installFoliateLayout();
  });

  afterEach(() => {
    paginator.destroy();
    paginator.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function open(flow: "scrolled" | "paginated") {
    paginator = new Paginator();
    paginator.addEventListener("load", layout.fill);
    paginator.open(makeTestBook());
    paginator.setAttribute("margin", "0px");
    paginator.setAttribute("flow", flow);
    document.body.append(paginator);
    await paginator.goTo({ index: 0, anchor: 0 });
    await settle();
    reasons = [];
    paginator.addEventListener("relocate", (e: Event) => {
      reasons.push((e as CustomEvent<{ reason: string }>).detail.reason);
    });
  }

  describe("«Скролл»", () => {
    beforeEach(() => open("scrolled"));

    it("первая прокрутка после открытия с начала — scroll", async () => {
      layout.scrollTo(300);
      await settle();

      expect(reasons).toEqual(["scroll"]);
    });

    it("прокрутка сразу после перехода, слившаяся с ним в одну, — scroll", async () => {
      await paginator.goTo({ index: 0, anchor: (doc: Document) => doc.getElementById("p3") });
      layout.scrollTo(700);
      await settle();

      expect(reasons).toEqual(["navigation", "scroll"]);
    });

    it("возврат прокруткой на прежнее место — тоже scroll", async () => {
      layout.scrollTo(300);
      await settle();
      layout.scrollTo(0);
      await settle();

      expect(reasons).toEqual(["scroll", "scroll"]);
    });

    // Зелёный и до правки; ловит версию, в которой движок не запоминает, куда сам поставил страницу.
    it("переход, сдвинувший страницу, не повторяется как scroll", async () => {
      await paginator.goTo({ index: 0, anchor: (doc: Document) => doc.getElementById("p3") });
      expect(layout.offset()).toBe(300);
      await settle();

      expect(reasons).toEqual(["navigation"]);
    });

    it("шаг — одно сообщение page", async () => {
      await paginator.next();
      expect(layout.offset()).toBe(600);
      await settle();

      expect(reasons).toEqual(["page"]);
    });

    it("сброс прокрутки при долгой загрузке раздела — не scroll", async () => {
      layout.scrollTo(300);
      await settle();
      reasons.length = 0;
      layout.slowLoad(400);
      const opened = paginator.goTo({ index: 1, anchor: 0 });
      await settle(5);
      layout.scrollTo(0);
      await opened;
      await settle();

      expect(reasons.filter((reason) => reason !== "anchor")).toEqual(["navigation"]);
    });

    it("остановка прокрутки после закрытия книги не роняет движок", async () => {
      layout.scrollTo(300);
      await settle();
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        layout.scrollTo(500);
        vi.advanceTimersByTime(20);
        paginator.destroy();
        expect(() => vi.advanceTimersByTime(300)).not.toThrow();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("«Страницы»", () => {
    beforeEach(() => open("paginated"));

    // Зелёный и до правки; ловит версию, которая любое смахивание считает вернувшимся.
    it("палец перелистнул — snap", async () => {
      await layout.swipe(120, true);
      await settle();

      expect(layout.offset()).toBe(800);
      expect(reasons).toEqual(["snap"]);
    });

    it("палец отпустил, страница вернулась — anchor", async () => {
      await layout.swipe(60, false);
      await settle();

      expect(layout.offset()).toBe(400);
      expect(reasons).toEqual(["anchor"]);
    });

    it.each([
      ["пальцем вперёд", 0, 1, () => layout.swipe(120, true)],
      ["шагом вперёд", 0, 1, () => paginator.next()],
      ["пальцем назад", 1, 0, () => layout.swipe(-120, true)],
      ["шагом назад", 1, 0, () => paginator.prev()],
    ])("через границу раздела %s — пустая страница за краем названа edge", async (_, from, to, turn) => {
      const lastPage = 1200;
      const firstPage = 400;
      await paginator.goTo({ index: from, anchor: to });
      expect(layout.offset()).toBe(to ? lastPage : firstPage);
      reasons.length = 0;
      await turn();
      await settle();

      expect(paginator.getContents()[0].index).toBe(to);
      expect(layout.offset()).toBe(to ? firstPage : lastPage);
      expect(reasons.filter((reason) => reason !== "anchor")).toEqual(["edge", "navigation"]);
    });
  });
});
