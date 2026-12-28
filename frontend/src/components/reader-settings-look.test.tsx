// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LOOKS, lookOf } from "@/test/looks";
import { DEFAULT_SETTINGS, FONT_OPTIONS } from "../constants/reader-defaults";
import type { ReaderSettings } from "../types/reader-settings";
import MobileReaderToolbar from "./mobile/mobile-reader-toolbar";
import ReaderSettingsPanel from "./reader-settings-panel";

const settings: ReaderSettings = {
  ...DEFAULT_SETTINGS,
  theme: "warm",
  flow: "scrolled",
  fontFamily: FONT_OPTIONS[1].value,
  hyphenate: false,
  justify: false,
};

function renderDesktop(patch: Partial<ReaderSettings> = {}) {
  render(<ReaderSettingsPanel settings={{ ...settings, ...patch }} onChange={vi.fn()} />);
}

function renderMobile(patch: Partial<ReaderSettings> = {}) {
  const { container } = render(
    <MobileReaderToolbar
      bookTitle="Книга"
      fraction={0}
      tocItems={[]}
      currentTocHref=""
      settings={{ ...settings, ...patch }}
      onSettingsChange={vi.fn()}
      onTocSelect={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  const opener = container.querySelectorAll("button[aria-expanded]")[1];
  fireEvent.click(opener);
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

// Тема, режим, размер и вкладки зелёные и до правки; ловят перепутанные виды выбранной и невыбранной кнопки
// и телефон, потерявший свой размер.
describe.each([
  ["компьютер", renderDesktop, { padding: "6px 12px", fontSize: "13px" },
    { gridTemplateColumns: "1fr", gap: "4px", marginBottom: "16px" }],
  ["телефон", renderMobile, { padding: "12px 16px", fontSize: "14px" },
    { gridTemplateColumns: "1fr 1fr", gap: "6px", marginBottom: "20px" }],
])("вид настроек читалки: %s", (_, renderSettings, size, fontList) => {
  it.each([
    ["тема", "Тёплая", ["Тёмная", "Светлая"]],
    ["режим", "Скролл", ["Страницы"]],
    ["шрифт", "Palatino", ["Georgia", "Arial", "Helvetica Neue", "Verdana"]],
  ])("%s: выбранная кнопка золотая, остальные — нет", (_name, selected, others) => {
    renderSettings();
    expect(lookOf(button(selected))).toEqual(LOOKS.dimGoldButton10);
    for (const other of others) expect(lookOf(button(other))).toEqual(LOOKS.unselectedButton);
  });

  it("шрифт руками не выбирали: выделена Georgia", () => {
    renderSettings({ fontFamily: DEFAULT_SETTINGS.fontFamily });
    expect(lookOf(button("Georgia"))).toEqual(LOOKS.dimGoldButton10);
    for (const { label } of FONT_OPTIONS.slice(1)) expect(lookOf(button(label))).toEqual(LOOKS.unselectedButton);
  });

  it.each([
    ["Переносы", "По ширине", { hyphenate: true }],
    ["По ширине", "Переносы", { justify: true }],
  ])("«%s» включены, «%s» — нет", (on, off, patch) => {
    renderSettings(patch);
    expect(lookOf(button(on))).toEqual(LOOKS.dimGoldButton10);
    expect(lookOf(button(off))).toEqual(LOOKS.unselectedButton);
  });

  it("размер у каждого окна свой, шрифт на кнопке — тот, который она выбирает", () => {
    renderSettings();
    for (const name of ["Тёплая", "Страницы", "Переносы", "По ширине", "Arial"]) {
      expect(button(name)).toHaveStyle({ ...size, borderRadius: "6px" });
    }
    expect(button("Arial")).toHaveStyle({ fontFamily: FONT_OPTIONS[2].value, textAlign: "left" });
  });

  // На телефоне зелёный и до правки; ловит окно, получившее размеры другого.
  it("шрифты: на телефоне в две колонки, на компьютере в одну; отступы между группами свои", () => {
    renderSettings();
    expect(button("Arial").parentElement).toHaveStyle(fontList);
    for (const name of ["Тёплая", "Страницы"]) {
      expect(button(name).parentElement).toHaveStyle({ marginBottom: fontList.marginBottom });
    }
  });
});

it("вкладки настроек: золотая — открытая", () => {
  renderDesktop();
  expect(lookOf(button("Общие"))).toEqual(LOOKS.dimGoldButton10);
  expect(lookOf(button("Зоны тапа"))).toEqual(LOOKS.unselectedButton);
  fireEvent.click(button("Зоны тапа"));
  expect(lookOf(button("Общие"))).toEqual(LOOKS.unselectedButton);
  expect(lookOf(button("Зоны тапа"))).toEqual(LOOKS.dimGoldButton10);
});
