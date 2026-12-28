// jsdom не считает раскладку и не прокручивает. Здесь подставлены размеры абзацев, прокрутка
// по правилам браузера (пределы, событие только при сдвиге) и ResizeObserver; движок — настоящий.
import { vi } from "vitest";

const PORTRAIT = { width: 400, height: 600 };
const PARAGRAPHS = 18;
const SECTIONS = ["one", "two", "three"];

interface Box { left: number; top: number; right: number; bottom: number }

const toRect = ({ left, top, right, bottom }: Box) => new DOMRect(left, top, right - left, bottom - top);

class TestDOMRect implements Box {
  constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
  get left() { return this.x; }
  get top() { return this.y; }
  get right() { return this.x + this.width; }
  get bottom() { return this.y + this.height; }
}

export const settle = (ms = 320) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** `firstCfi` — собственный адрес первого раздела; у обложки это `__cover__`. */
export function makeTestBook(firstCfi?: string) {
  const section = (id: string, cfi?: string): {
    id: string; cfi?: string; size: number; linear?: string; load: () => Promise<string>;
  } => ({ id, cfi, size: 1000, load: async () => "about:blank" });
  return {
    dir: "ltr",
    sections: SECTIONS.map((id, index) => section(id, index === 0 ? firstCfi : undefined)),
    resolveHref: (href: string) => ({
      index: SECTIONS.indexOf(href.split("#")[0]),
      anchor: (doc: Document) => doc.getElementById(href.split("#")[1]),
    }),
  };
}

export function installFoliateLayout({ width: WIDTH, height: HEIGHT } = PORTRAIT) {
  let paragraphHeight = 100;
  let container: HTMLElement | null = null;
  let content: Document | null = null;
  const offset = { scrollTop: 0, scrollLeft: 0 };
  const resizeCallbacks = new Set<() => void>();

  const scrolled = () =>
    (container?.getRootNode() as ShadowRoot | undefined)?.host.getAttribute("flow") === "scrolled";
  const perColumn = () => Math.floor(HEIGHT / paragraphHeight);
  // Ширину колонки движок записал в документ; остаток до страницы — просветы между колонками.
  const columns = () => {
    const width = parseFloat(content?.documentElement.style.getPropertyValue("column-width") ?? "");
    return width > 0 ? Math.floor(WIDTH / width) : 1;
  };
  const columnCount = () => Math.ceil(PARAGRAPHS / perColumn());
  // Длину содержимого вместе с пустыми страницами задаёт движок; до загрузки раздела она в процентах.
  const extent = () => {
    const element = container?.firstElementChild as HTMLElement | null | undefined;
    const length = (scrolled() ? element?.style.height : element?.style.width) ?? "";
    return length.endsWith("px") ? parseFloat(length) : 0;
  };

  const paragraphBox = (index: number): Box => {
    if (scrolled()) {
      return { left: 0, right: WIDTH, top: index * paragraphHeight, bottom: (index + 1) * paragraphHeight };
    }
    const step = WIDTH / columns();
    const left = Math.floor(index / perColumn()) * step;
    const top = (index % perColumn()) * paragraphHeight;
    return { left, right: left + step, top, bottom: top + paragraphHeight };
  };
  const wholeBox = (): Box => scrolled()
    ? { left: 0, top: 0, right: WIDTH, bottom: PARAGRAPHS * paragraphHeight }
    : { left: 0, top: 0, right: columnCount() * WIDTH / columns(), bottom: HEIGHT };
  const paragraphIndex = (node: Node | null): number => {
    const element = node?.nodeType === 1 ? (node as Element) : node?.parentElement;
    const paragraph = element?.closest("p");
    return paragraph ? Array.from(paragraph.parentElement!.children).indexOf(paragraph) : -1;
  };
  const nodeBox = (node: Node): Box => {
    const index = paragraphIndex(node);
    return index < 0 ? wholeBox() : paragraphBox(index);
  };
  const rangeBox = (range: Range): Box => {
    const from = paragraphIndex(range.startContainer);
    const to = paragraphIndex(range.endContainer);
    if (from < 0 || to < 0) return wholeBox();
    const a = paragraphBox(from);
    const b = paragraphBox(to);
    return { left: a.left, top: Math.min(a.top, b.top), right: b.right, bottom: Math.max(a.bottom, b.bottom) };
  };

  function rangeRect(this: Range) { return toRect(rangeBox(this)); }

  const installRects = (win: typeof globalThis) => {
    win.Range.prototype.getBoundingClientRect = rangeRect;
    win.Range.prototype.getClientRects = function () {
      return [toRect(paragraphIndex(this.startContainer) < 0 ? wholeBox() : nodeBox(this.startContainer))] as unknown as DOMRectList;
    };
    win.Element.prototype.getBoundingClientRect = function () { return toRect(nodeBox(this)); };
    win.Element.prototype.getClientRects = function () { return [toRect(nodeBox(this))] as unknown as DOMRectList; };
  };

  const moveTo = (prop: "scrollTop" | "scrollLeft", value: number) => {
    const horizontal = !scrolled();
    const limit = (prop === "scrollLeft") === horizontal ? Math.max(0, extent() - (horizontal ? WIDTH : HEIGHT)) : 0;
    const next = Math.max(0, Math.min(limit, value));
    if (next === offset[prop]) return;
    offset[prop] = next;
    setTimeout(() => container?.dispatchEvent(new Event("scroll")), 0);
  };

  // Фрейм внутри теневого дерева jsdom не загружает: документ раздела живёт во фрейме рядом.
  let loadDelay = 0;
  const frames = new Map<HTMLIFrameElement, HTMLIFrameElement>();
  const contentDocument = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentDocument")!;
  vi.spyOn(HTMLIFrameElement.prototype, "contentDocument", "get").mockImplementation(function (this: HTMLIFrameElement) {
    return contentDocument.get!.call(frames.get(this) ?? this) as Document | null;
  });
  vi.spyOn(HTMLIFrameElement.prototype, "src", "set").mockImplementation(function (this: HTMLIFrameElement) {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    frames.set(this, frame);
    // Фрейм, убранный из документа до конца загрузки, load не присылает.
    setTimeout(() => { if (this.isConnected) this.dispatchEvent(new Event("load")); }, loadDelay);
  });

  const attachShadow = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
    const root = attachShadow.call(this, init);
    if (this.localName === "foliate-paginator") {
      queueMicrotask(() => {
        container = root.getElementById("container");
        for (const prop of ["scrollTop", "scrollLeft"] as const) {
          Object.defineProperty(container, prop, {
            configurable: true,
            get: () => {
              moveTo(prop, offset[prop]);
              return offset[prop];
            },
            set: (value: number) => moveTo(prop, value),
          });
        }
      });
    }
    return root;
  });

  // Стили теневого дерева jsdom не применяет: предел числа колонок прочитан из текста стилей движка.
  const SPREAD = "--_max-column-count-spread";
  const maxColumns = (top: Element, read: (name: string) => string) => {
    const css = (top.getRootNode() as ShadowRoot).querySelector("style")!.textContent!;
    // Порядок правил в стилях: обычное письмо, вертикальное, затем они же в книжной ориентации.
    const rules = Array.from(css.matchAll(new RegExp(`${SPREAD}:\\s*var\\((--[\\w-]+)\\)`, "g")), ([, name]) => name);
    if (rules.length !== 4) throw new Error(`Правил для ${SPREAD} в стилях движка ${rules.length}, ожидалось 4`);
    const source = rules[(WIDTH > HEIGHT ? 0 : 2) + (top.classList.contains("vertical") ? 1 : 0)];
    return read(source) || new RegExp(`${source}:\\s*([^;]+);`).exec(css)![1];
  };
  const computedStyle = globalThis.getComputedStyle;
  vi.stubGlobal("getComputedStyle", (element: Element) => {
    const style = computedStyle(element);
    const read = style.getPropertyValue.bind(style);
    style.getPropertyValue = (name) => (name === SPREAD ? maxColumns(element, read) : read(name));
    return style;
  });
  vi.stubGlobal("DOMRect", TestDOMRect);
  vi.stubGlobal("visualViewport", { scale: 1 });
  vi.stubGlobal("ResizeObserver", class {
    readonly run: () => void;
    constructor(callback: () => void) { this.run = callback; }
    observe() { resizeCallbacks.add(this.run); }
    unobserve() { resizeCallbacks.delete(this.run); }
    disconnect() { resizeCallbacks.delete(this.run); }
  });
  Range.prototype.getBoundingClientRect = rangeRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (container && this.parentNode === container) {
      return toRect({ left: 0, top: 0, right: scrolled() ? WIDTH : extent(), bottom: scrolled() ? extent() : HEIGHT });
    }
    return toRect({ left: 0, top: 0, right: WIDTH, bottom: HEIGHT });
  });

  const touch = (target: EventTarget, type: string, x: number, touches: number) => {
    const point = { screenX: x, screenY: 300, clientX: x, clientY: 300 };
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { changedTouches: [point], touches: Array.from({ length: touches }, () => point) });
    target.dispatchEvent(event);
  };

  /** Палец лёг; дальше его события идут туда же, даже если раздел на экране сменился. */
  const finger = () => {
    const page = container!.querySelector("iframe")!.contentDocument;
    const target = page === content ? content! : (container!.getRootNode() as ShadowRoot).host;
    let x = 300;
    touch(target, "touchstart", x, 1);
    return {
      move: (dx: number) => {
        x = 300 - dx;
        touch(target, "touchmove", x, 1);
      },
      up: () => touch(target, "touchend", x, 0),
    };
  };

  return {
    /** Наполнить загруженный раздел абзацами; вешается на событие `load` движка. */
    fill: (event: Event) => {
      const { doc, index } = (event as CustomEvent<{ doc: Document; index: number }>).detail;
      installRects(doc.defaultView as unknown as typeof globalThis);
      Object.defineProperty(doc, "fonts", { configurable: true, value: { ready: Promise.resolve() } });
      doc.body.innerHTML = Array.from({ length: PARAGRAPHS }, (_, i) => `<p id="p${i}">${SECTIONS[index]} ${i}</p>`).join("");
      content = doc;
    },
    /** Страницу сдвинул браузер по жесту человека: колесо, палец, полоса. */
    scrollTo: (value: number) => moveTo("scrollTop", value),
    /** Сколько миллисекунд грузится следующий раздел. */
    slowLoad: (ms: number) => { loadDelay = ms; },
    offset: () => (scrolled() ? offset.scrollTop : offset.scrollLeft),
    doc: () => content!,
    /** Пересчёт раскладки: размер окна, шрифт, догрузившиеся картинки. */
    relayout: (height = paragraphHeight) => {
      paragraphHeight = height;
      for (const run of [...resizeCallbacks]) run();
    },
    /** Палец увёл страницу и отпустил её: `turn` — с размаху, иначе остановился и отпустил. */
    swipe: async (dx: number, turn: boolean) => {
      const { move, up } = finger();
      await settle(5);
      move(dx);
      if (!turn) {
        await settle(5);
        move(dx);
      }
      up();
    },
    finger,
  };
}

export type FoliateLayout = ReturnType<typeof installFoliateLayout>;
