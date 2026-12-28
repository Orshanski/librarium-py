// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const svg = (viewBox: string) => ({ type: "image/svg+xml", html: `<svg xmlns="http://www.w3.org/2000/svg" ${viewBox}/>` });
const page = (html: string, natural?: [number, number]) => ({ type: "text/html", html, natural });
type Page = { type: string; html: string; natural?: [number, number] };

describe("EPUB с жёсткой вёрсткой: размер страницы", () => {
  let root: ShadowRoot;

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} });
    vi.stubGlobal("CSSStyleSheet", class { replaceSync() {} });
    const attachShadow = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
      root = attachShadow.call(this, init);
      return root;
    });
    // Фрейм внутри теневого дерева jsdom не загружает.
    vi.spyOn(HTMLIFrameElement.prototype, "src", "set").mockImplementation(function (this: HTMLIFrameElement) {
      queueMicrotask(() => this.dispatchEvent(new Event("load")));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function pageSize({ type, html, natural }: Page, viewport?: { width: string; height: string }) {
    const doc = new DOMParser().parseFromString(html, type as DOMParserSupportedType);
    const img = doc.querySelector("img");
    if (img && natural) {
      Object.defineProperty(img, "naturalWidth", { value: natural[0] });
      Object.defineProperty(img, "naturalHeight", { value: natural[1] });
    }
    vi.spyOn(HTMLIFrameElement.prototype, "contentDocument", "get").mockReturnValue(doc);
    // @ts-expect-error vendored Foliate JS has no TypeScript declarations.
    const { FixedLayout } = await import("./fixed-layout.js");
    const layout = new FixedLayout();
    layout.open({ sections: [{ load: async () => "page" }], rendition: { spread: "none", viewport } });
    await layout.goToSpread(0);
    const { width, height } = root.querySelector("iframe")!.style;
    return [width, height];
  }

  it.each<[string, Page, string[]]>([
    ["viewBox через запятые", svg('viewBox="0,0,600,900"'), ["600px", "900px"]],
    ["viewBox с лишними пробелами", svg('viewBox=" 0  0 600  900 "'), ["600px", "900px"]],
    ["картинка не загрузилась, размер в атрибутах", page('<img width="600" height="900">'), ["600px", "900px"]],
    // Ниже — зелёные и до сведения.
    // Ловит разбор viewBox только по запятым.
    ["обычный viewBox", svg('viewBox="0 0 600 900"'), ["600px", "900px"]],
    // Ловит размер, взятый только из атрибутов.
    ["загруженная картинка", page("<img>", [600, 900]), ["600px", "900px"]],
    // Ловят картинку, поставленную раньше meta, и чужой запасной размер.
    ["размер из meta главнее картинки",
      page('<meta name="viewport" content="width=700, height=800"><img>', [600, 900]), ["700px", "800px"]],
    ["svg без размера", svg(""), ["", ""]],
    ["картинка без размера", page("<img>"), ["0px", "0px"]],
  ])("%s", async (_, content, size) => {
    expect(await pageSize(content)).toEqual(size);
  });

  it("размер из книги главнее картинки", async () => {
    expect(await pageSize(page("<img>", [600, 900]), { width: "700", height: "800" })).toEqual(["700px", "800px"]);
  });
});
