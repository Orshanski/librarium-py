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

describe("листание и смена главы", () => {
  let layout: FoliateLayout;
  let paginator: Paginator;
  let book: ReturnType<typeof makeTestBook>;
  let reasons: string[];
  let loaded: number[];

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
    book = makeTestBook();
    paginator.open(book);
    paginator.setAttribute("margin", "0px");
    paginator.setAttribute("flow", flow);
    document.body.append(paginator);
    await paginator.goTo({ index: 0, anchor: 0 });
    await settle();
    reasons = [];
    paginator.addEventListener("relocate", (e: Event) => {
      reasons.push((e as CustomEvent<{ reason: string }>).detail.reason);
    });
    loaded = [];
    paginator.addEventListener("load", (e: Event) => {
      loaded.push((e as CustomEvent<{ index: number }>).detail.index);
    });
  }

  const chapter = () => paginator.getContents()[0].index;
  const finished = (jump: Promise<unknown>) =>
    Promise.race([jump.then(() => true), settle(800).then(() => false)]);

  // «Страницы» зелёные и до правки; ловят край книги, потерянный при сведении режимов.
  describe.each(["scrolled", "paginated"] as const)("край книги, %s", (flow) => {
    beforeEach(() => open(flow));
    const step = (dir: number) => (dir < 0 ? paginator.prev() : paginator.next());

    it.each([
      ["в начале", -1, 0, undefined],
      ["в конце", 1, 2, undefined],
      ["в начале, перед ним глава linear=no", -1, 1, 0],
      ["в конце, за ним глава linear=no", 1, 1, 2],
    ])("лишний шаг %s ничего не делает, движок отвечает дальше", async (_, dir, index, skipped) => {
      if (skipped != null) book.sections[skipped].linear = "no";
      await paginator.goTo({ index, anchor: dir < 0 ? 0 : 1 });
      if (flow === "scrolled" && dir > 0) layout.scrollTo(1200);
      await settle();
      const edge = layout.offset();
      loaded.length = 0;
      reasons.length = 0;

      await step(dir);
      await step(dir);
      expect(layout.offset()).toBe(edge);
      expect(loaded).toEqual([]);
      expect(reasons).toEqual([]);

      await step(-dir);
      expect(layout.offset()).not.toBe(edge);
      expect(chapter()).toBe(index);
      const other = index === 1 ? 2 - skipped! : 1;
      expect(await finished(paginator.goTo({ index: other, anchor: 0 }))).toBe(true);
      expect(chapter()).toBe(other);
    });
  });

  // Зелёный и до правки; ловит версию, которая в «Скролле» считает краем книги предпоследний экран.
  it.each([
    ["последний шаг вперёд", 2, 900, 1200, () => paginator.next()],
    ["последний шаг назад", 0, 300, 0, () => paginator.prev()],
  ])("«Скролл»: %s доводит до самого края книги", async (_, index, from, edge, step) => {
    await open("scrolled");
    await paginator.goTo({ index, anchor: 0 });
    layout.scrollTo(from);
    await settle();
    await step();

    expect(layout.offset()).toBe(edge);
    expect(chapter()).toBe(index);
  });

  it("ошибка внутри шага не оставляет движок занятым", async () => {
    await open("scrolled");
    layout.scrollTo(1200);
    await settle();
    book.sections[1].load = () => Promise.resolve(42 as unknown as string);
    await expect(paginator.next()).rejects.toThrow("is not string");

    expect(await finished(paginator.goTo({ index: 2, anchor: 0 }))).toBe(true);
    expect(chapter()).toBe(2);
    await paginator.next();
    expect(layout.offset()).toBe(600);
  });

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

  describe("глава грузится", () => {
    beforeEach(() => open("paginated"));

    /** После загрузки всё работает: палец и шаг листают по странице. */
    async function expectPagesTurn() {
      layout.slowLoad(0);
      expect(layout.offset()).toBe(400);
      await layout.swipe(120, true);
      await settle(50);
      expect(layout.offset()).toBe(800);
      expect(await finished(paginator.next())).toBe(true);
      expect(layout.offset()).toBe(1200);
    }

    const DIRECTIONS = [["вперёд", 120], ["назад", -120]] as const;

    it.each(DIRECTIONS)("смахивание %s по пустой заготовке ничего не листает", async (_, dx) => {
      layout.slowLoad(100);
      const jump = paginator.goTo({ index: 1, anchor: 0 });
      await settle(20);
      await layout.swipe(dx, true);

      expect(await finished(jump)).toBe(true);
      expect(loaded).toEqual([1]);
      expect(chapter()).toBe(1);
      await expectPagesTurn();
    });

    it.each([
      ["вперёд", "лёг до перехода", 120, 1, 0],
      ["вперёд", "лёг после начала перехода", 120, 1, 0],
      ["назад", "лёг до перехода", -120, 0, 2],
      ["назад", "лёг после начала перехода", -120, 0, 2],
    ])("смахивание %s на краю прежней главы, пока готовится файл новой: %s", async (_, down, dx, edge, target) => {
      await paginator.goTo({ index: 1, anchor: edge });
      loaded.length = 0;
      const before = layout.offset();
      book.sections[target].load = () => settle(100).then(() => "about:blank");
      let finger = layout.finger();
      const jump = paginator.goTo({ index: target, anchor: 0 });
      await settle(20);
      if (down === "лёг после начала перехода") finger = layout.finger();
      finger.move(dx);
      expect(layout.offset()).toBe(before);
      finger.up();

      expect(await finished(jump)).toBe(true);
      expect(loaded).toEqual([target]);
      expect(chapter()).toBe(target);
      await expectPagesTurn();
    });

    it.each(DIRECTIONS.flatMap(([name, dx]) => [
      [`лёг до загрузки, поднялся во время неё, ${name}`, dx, "до", "во время"],
      [`лёг до загрузки, поднялся сразу после, ${name}`, dx, "до", "после"],
      [`лёг во время загрузки, поднялся сразу после, ${name}`, dx, "во время", "после"],
    ] as const))("палец %s", async (_, dx, down, up) => {
      layout.slowLoad(100);
      let finger = layout.finger();
      if (down === "до") finger.move(dx);
      const jump = paginator.goTo({ index: 1, anchor: 0 });
      await settle(20);
      if (down === "во время") {
        finger = layout.finger();
        finger.move(dx);
      }
      if (up === "после") {
        await jump;
        finger.move(dx * 1.5);
      }
      finger.up();
      expect(await finished(jump)).toBe(true);
      await settle(50);

      expect(loaded).toEqual([1]);
      await expectPagesTurn();
    });

    it("палец поднялся, и в том же кадре началась смена главы", async () => {
      await layout.swipe(120, true);
      const jump = paginator.goTo({ index: 1, anchor: 0 });
      expect(await finished(jump)).toBe(true);
      await settle(50);

      expect(loaded).toEqual([1]);
      await expectPagesTurn();
    });

    it.each([
      ["вперёд", 0, 1, 120, () => paginator.next()],
      ["назад", 1, 0, -120, () => paginator.prev()],
    ])("смахнул %s через границу и сразу шагнул — глава не пропущена", async (_, from, to, dx, step) => {
      await paginator.goTo({ index: from, anchor: to });
      loaded.length = 0;
      layout.slowLoad(100);
      await layout.swipe(dx, true);
      await settle(40);

      expect(await finished(step())).toBe(true);
      expect(loaded).toEqual([to]);
      expect(chapter()).toBe(to);
      expect(layout.offset()).toBe(800);
    });

    // Зелёный и до правки; ловит версию, которая вместе со смахиванием отбрасывает и касание.
    it("касание, начатое на прежней главе, остаётся касанием", async () => {
      const onTap = vi.fn();
      paginator.addEventListener("tap", onTap);
      layout.slowLoad(100);
      const finger = layout.finger();
      const jump = paginator.goTo({ index: 1, anchor: 0 });
      await settle(20);
      finger.up();
      expect(await finished(jump)).toBe(true);

      expect(onTap).toHaveBeenCalledTimes(1);
      await expectPagesTurn();
    });

    it("два перехода ждут один: выполнены по порядку, глава — от последнего", async () => {
      layout.slowLoad(50);
      const jumps = [1, 2, 0].map((index) => paginator.goTo({ index, anchor: 0 }));

      expect(await finished(Promise.all(jumps))).toBe(true);
      expect(loaded).toEqual([1, 2, 0]);
      expect(chapter()).toBe(0);
      await expectPagesTurn();
    });

    it("переход в главу, которая уже грузится, второй раз её не грузит", async () => {
      layout.slowLoad(50);
      const jumps = [
        paginator.goTo({ index: 1, anchor: 0 }),
        paginator.goTo({ index: 1, anchor: (doc: Document) => doc.getElementById("p7") }),
      ];

      expect(await finished(Promise.all(jumps))).toBe(true);
      expect(loaded).toEqual([1]);
      expect(layout.offset()).toBe(800);
    });

    // Оба зелёные и до правки. Ловят загрузку, которая после отказа числится идущей.
    it.each([
      ["файла нет",() => Promise.reject(new Error("нет файла"))],
      ["вместо адреса пришло не то", () => Promise.resolve(42 as unknown as string)],
    ])("глава не загрузилась, %s — следующий переход выполняется", async (_, load) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      book.sections[1].load = load;
      const jumps = [1, 2].map((index) => paginator.goTo({ index, anchor: 0 }));

      expect(await finished(Promise.allSettled(jumps))).toBe(true);
      expect(chapter()).toBe(2);
      await expectPagesTurn();
    });

    it.each([
      ["грузится фрейм", () => layout.slowLoad(50)],
      ["готовится файл", () => { book.sections[1].load = () => settle(50).then(() => "about:blank"); }],
    ])("книгу закрыли, пока %s: ждущий переход и шаг ничего не трогают", async (_, slow) => {
      slow();
      const ready = vi.spyOn(book.sections[2], "load");
      const failed = vi.fn();
      paginator.goTo({ index: 1, anchor: 0 }).catch(failed);
      paginator.goTo({ index: 2, anchor: 0 }).catch(failed);
      paginator.next().catch(failed);
      await settle(20);
      reasons.length = 0;
      paginator.destroy();
      await settle(300);

      expect(failed).not.toHaveBeenCalled();
      expect(ready).not.toHaveBeenCalled();
      expect(paginator.getContents()).toEqual([]);
      expect(reasons).toEqual([]);
    });
  });
});

describe("после переключения раздел выглядит как открытый сразу в этом режиме", () => {
  const IMG = '<img width="100" height="100"';
  const PAGES = {
    "обложка": `<section class="cover-page">${IMG}/></section>`,
    "обложка с размерами от издателя":
      `<section class="cover-page">${IMG} style="width: 90%; height: 70%; margin-top: 7px; max-height: 80%"/></section>`,
    "картинка в тексте": `<p>текст</p>${IMG}/>`,
    "картинка в тексте с пределом от издателя": `<p>текст</p>${IMG} style="max-height: 50% !important"/>`,
    "картинка под заголовком":
      `<div class="keep-together"><header class="title"><h1>Глава</h1></header>${IMG}/></div>`,
    "картинка под заголовком, предел связки от издателя":
      `<div class="keep-together" style="max-height: 60%"><header class="title"><h1>Глава</h1></header>${IMG}/></div>`,
  };
  type Flow = "scrolled" | "paginated";
  let layout: FoliateLayout;
  let paginators: Paginator[];
  let reasons: string[];

  beforeEach(() => {
    layout = installFoliateLayout({ width: 600, height: 400 });
    paginators = [];
    reasons = [];
  });

  afterEach(() => {
    for (const paginator of paginators) {
      paginator.destroy();
      paginator.remove();
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function open(flow: Flow, html: string, inlineSize = "300px"): Promise<Paginator> {
    const paginator = new Paginator();
    paginators.push(paginator);
    paginator.addEventListener("load", (e: Event) => {
      layout.fill(e);
      const { doc } = (e as CustomEvent<{ doc: Document }>).detail;
      doc.body.innerHTML = html;
      doc.documentElement.style.cssText = "position: relative; margin-left: 3px; max-width: 90%";
      doc.body.style.cssText = "max-height: 80%; margin: 5px";
    });
    const book = makeTestBook("__cover__");
    Object.assign(book.sections[0], { isCover: html.includes("cover-page") });
    paginator.open(book);
    for (const [name, value] of [["margin", "10px"], ["gap", "5%"], ["max-inline-size", inlineSize], ["flow", flow]])
      paginator.setAttribute(name, value);
    document.body.append(paginator);
    await paginator.goTo({ index: 0, anchor: 0 });
    await settle();
    paginator.addEventListener("relocate", (e: Event) => {
      reasons.push((e as CustomEvent<{ reason: string }>).detail.reason);
    });
    return paginator;
  }

  /** Порядок свойств в `style` значения не имеет. */
  const look = (paginator: Paginator) =>
    Array.from((paginator.getContents()[0].doc as Document).querySelectorAll<HTMLElement>("html, body, body *"), (el) => ({
      element: `${el.localName}.${el.className}`,
      styles: Array.from(el.style, (name) =>
        `${name}: ${el.style.getPropertyValue(name)} ${el.style.getPropertyPriority(name)}`).sort(),
    }));

  const cases = Object.entries(PAGES).flatMap(([name, html]) => [
    [name, "paginated", "scrolled", html],
    [name, "scrolled", "paginated", html],
  ] as const);

  it.each(cases)("%s, %s → %s и обратно", async (_, from, to, html) => {
    const switched = await open(from, html);
    layout.relayout();
    const before = look(switched);
    switched.setAttribute("flow", to);
    await settle();
    const after = look(switched);
    switched.setAttribute("flow", from);
    await settle();
    const back = look(switched);
    expect(reasons.filter((reason) => reason !== "anchor")).toEqual([]);

    switched.remove();
    expect(after).toEqual(look(await open(to, html)));
    expect(back).toEqual(before);
    expect(after).not.toEqual(before);
  });

  // Первые три строки зелёные и до правки: ловят раскладку, которая считает предел с другим полем.
  it.each([
    ["обычная страница", "10px", "380px", "268px"],
    ["обложка упёрлась в предел", "150px", "100px", "100px"],
    ["страница ровно в два поля", "200px", "0px", "0px"],
    ["страница ниже двух полей", "300px", "0px", "0px"],
  ])("предел высоты у картинки и обложки один: %s", async (_, margin, limit, coverHeight) => {
    const paginator = await open("paginated", PAGES["обложка"]);
    paginator.setAttribute("margin", margin);
    layout.relayout();
    const { style } = (paginator.getContents()[0].doc as Document).querySelector("img")!;

    expect(style.maxHeight).toBe(limit);
    expect(style.height).toBe(coverHeight);
  });

  // Первые две строки зелёные и до правки: ловят предел, взятый от высоты.
  it.each([
    ["обычная страница", "10px", "580px"],
    ["страница ровно в два поля", "300px", "0px"],
    ["страница уже двух полей", "350px", "0px"],
  ])("вертикальное письмо, предел ширины картинки: %s", async (_, margin, limit) => {
    const paginator = await open("paginated", `<style>body { writing-mode: vertical-rl }</style>${IMG}/>`);
    paginator.setAttribute("margin", margin);
    layout.relayout();
    expect((paginator.getContents()[0].doc as Document).querySelector("img")!.style.maxWidth).toBe(limit);
  });

  it("поворот из одной колонки в две и обратно: обложка справа только в две", async () => {
    const paginator = await open("paginated", PAGES["обложка"], "1000px");
    const single = look(paginator);
    paginator.setAttribute("max-inline-size", "300px");
    const double = look(paginator);
    paginator.setAttribute("max-inline-size", "1000px");

    expect(single.map(({ element }) => element)).toEqual(["html.", "body.", "section.cover-page", "img."]);
    expect(double.map(({ element }) => element))
      .toEqual(["html.", "body.", "div.foliate-cover-left-spacer", "section.cover-page", "img."]);
    expect(look(paginator)).toEqual(single);
  });

  it("слово длиннее строки переносится в обоих режимах", async () => {
    const paginator = await open("scrolled", PAGES["картинка в тексте"]);
    const { style } = (paginator.getContents()[0].doc as Document).documentElement;
    for (const flow of ["scrolled", "paginated", "scrolled"]) {
      paginator.setAttribute("flow", flow);
      expect(style.overflowWrap).toBe("break-word");
    }
  });

  it("тема, сменённая в открытом разделе, переживает смену режима", async () => {
    const paginator = await open("paginated", PAGES["картинка в тексте"]);
    const { style } = (paginator.getContents()[0].doc as Document).documentElement;
    style.setProperty("--user-bg", "black");
    paginator.setAttribute("flow", "scrolled");
    expect(style.getPropertyValue("--user-bg")).toBe("black");
  });

  it.each([
    ["в «Страницах»", "paginated", "268px"],
    ["после переключения в «Скролл»", "scrolled", ""],
  ])("обложка догрузилась %s: размер от действующей раскладки", async (_, flow, width) => {
    const paginator = await open("paginated", '<section class="cover-page"><img/></section>');
    paginator.setAttribute("flow", flow);
    const img = (paginator.getContents()[0].doc as Document).querySelector("img")!;
    expect(img.style.width).toBe("");
    img.setAttribute("width", "100");
    img.setAttribute("height", "100");
    img.dispatchEvent(new Event("load"));

    expect(img.style.width).toBe(width);
  });

  it("предел ширины от книги читается заново при каждой раскладке", async () => {
    const paginator = await open("paginated", `<style>img { max-width: 50% }</style>${IMG}/>`);
    const doc = paginator.getContents()[0].doc as Document;
    const img = doc.querySelector("img")!;
    expect(img.style.maxWidth).toBe("50%");
    doc.querySelector("body style")!.textContent = "img { max-width: 30% }";
    layout.relayout();
    expect(img.style.maxWidth).toBe("30%");
  });

  // Окно 600×400, поле 10: предел высоты картинки 380.
  const SVG = '<svg width="100%" height="100%"';
  it.each([
    ["вдвое выше своей ширины", '<img width="500" height="1000"/>', "380px", "min(100%, 190px)"],
    ["растянута издателем", '<img width="100" height="200" style="width: 100%"/>', "380px", "min(100%, 190px)"],
    ["размер неизвестен", "<img/>", "380px", "min(100%)"],
    ["предел издателя меньше", '<img width="100" height="100" style="max-width: 40%; max-height: 90px"/>',
      "90px", "min(100%, 40%, 90px)"],
    ["предел издателя больше", '<img width="100" height="100" style="max-width: 900px; max-height: 900px"/>',
      "380px","min(100%, 900px, 380px)"],
    ["предел издателя в процентах высоты", '<img width="100" height="100" style="max-height: 50%"/>',
      "380px", "min(100%, 380px)"],
    ["нулевой предел издателя не считается", '<img width="100" height="100" style="max-width: 0px; max-height: 0px"/>',
      "380px", "min(100%, 380px)"],
    ["svg вокруг большой картинки", `${SVG} viewBox="0 0 500 1000"><image/></svg>`, "380px", "min(100%, 190px)"],
    ["svg вокруг маленькой картинки", `${SVG} viewBox="0 0 50 100"><image/></svg>`, "380px", "min(100%, 50px)"],
    ["svg с рисунком", `${SVG} viewBox="0 0 24 24"><path/></svg>`, "380px", "min(100%, 380px)"],
    ["svg без viewBox", '<svg width="500" height="1000"><path/></svg>', "380px", "min(100%)"],
    ["video", '<video width="1000" height="500"></video>', "380px", "min(100%, 760px)"],
  ])("«Скролл», картинка помещается на экран: %s", async (_, html, maxHeight, maxWidth) => {
    const paginator = await open("scrolled", html);
    const el = (paginator.getContents()[0].doc as Document).querySelector<HTMLElement>("body > *")!;
    expect([el.style.maxHeight, el.style.maxWidth]).toEqual([maxHeight, maxWidth]);
  });

  it("«Скролл», вертикальное письмо: предел экрана — по ширине", async () => {
    const paginator = await open("scrolled",
      '<style>body { writing-mode: vertical-rl }</style><img width="1000" height="500"/>');
    const { style } = (paginator.getContents()[0].doc as Document).querySelector("img")!;
    expect([style.maxWidth, style.maxHeight]).toEqual(["580px", "min(100%, 290px)"]);
  });

  it("«Скролл»: пределы следуют за полем при новой раскладке", async () => {
    const paginator = await open("scrolled", PAGES["картинка в тексте"]);
    paginator.setAttribute("margin", "50px");
    layout.relayout();
    const { style } = (paginator.getContents()[0].doc as Document).querySelector("img")!;
    expect([style.maxHeight, style.maxWidth]).toEqual(["300px", "min(100%, 300px)"]);
  });

  it("«Скролл»: картинка догрузилась и получила предел ширины", async () => {
    const paginator = await open("scrolled", "<p>текст</p><img/>");
    const img = (paginator.getContents()[0].doc as Document).querySelector("img")!;
    img.setAttribute("width", "500");
    img.setAttribute("height", "1000");
    img.dispatchEvent(new Event("load"));
    expect(img.style.maxWidth).toBe("min(100%, 190px)");
  });

  it("«Скролл»: загрузка стилей главу заново не раскладывает", async () => {
    const paginator = await open("scrolled", "<style></style><img/>");
    const doc = paginator.getContents()[0].doc as Document;
    const img = doc.querySelector("img")!;
    // Новая раскладка увидела бы размер и поставила предел по нему.
    img.setAttribute("width", "500");
    img.setAttribute("height", "1000");
    doc.querySelector("body style")!.dispatchEvent(new Event("load"));
    expect(img.style.maxWidth).toBe("min(100%)");
  });

  it.each([
    ["FB2 и собранная", `<section class="cover-page">${IMG}/></section>`, "img"],
    ["svg издателя", `<div class="cover-page">${SVG} viewBox="0 0 50 100"><image/></svg></div>`, "svg"],
  ])("«Скролл», обложка по центру колонки: %s", async (_, html, selector) => {
    const paginator = await open("scrolled", html);
    const { style } = (paginator.getContents()[0].doc as Document).querySelector<HTMLElement>(selector)!;
    expect([style.display, style.getPropertyValue("margin-inline"), style.width]).toEqual(["block", "auto", ""]);
  });

  // Страница 600×400, поле 10, две колонки: предел картинки 380, связки 400.
  const LIMITS = ["width", "height", "margin-top", "max-height"];
  it.each([
    ["обложка", "img", ["268px", "268px", "66px", "380px"], 1, "380px"],
    ["картинка в тексте", "img", ["", "", "", "380px"], 0, "380px"],
    ["картинка под заголовком", ".keep-together", ["", "", "", "400px"], 0, ""],
  ] as const)("%s: в «Скролле» от страницы остаётся только предел высоты картинки", async (name, selector, limits, spacers, scrolledLimit) => {
    const paginator = await open("scrolled", PAGES[name]);
    const { doc } = paginator.getContents()[0] as { doc: Document };
    const { style } = doc.querySelector<HTMLElement>(selector)!;
    const seen = () => ({
      limits: LIMITS.map((limit) => style.getPropertyValue(limit)),
      spacers: doc.querySelectorAll(".foliate-cover-left-spacer").length,
      page: doc.documentElement.style.width,
    });
    const inScroll = { limits: ["", "", "", scrolledLimit], spacers: 0, page: "auto" };

    expect(seen()).toEqual(inScroll);
    paginator.setAttribute("flow", "paginated");
    expect(seen()).toEqual({ limits, spacers, page: "600px" });
    paginator.setAttribute("flow", "scrolled");
    expect(seen()).toEqual(inScroll);
  });
});
