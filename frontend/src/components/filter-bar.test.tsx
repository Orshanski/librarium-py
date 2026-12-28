// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LOOKS, lookOf } from "@/test/looks";
import FilterBar from "./filter-bar";
import type { FilterConfig } from "./filter-options";
import MobileFilterBar from "./mobile/mobile-filter-bar";

const filters: FilterConfig[] = [{
  key: "authorIds",
  label: "Автор",
  options: [
    { id: 1, name: "Семёнова" },
    { id: 2, name: "Терн" },
    { id: 3, name: "Гомер" },
  ],
}];

describe.each([
  ["FilterBar", FilterBar],
  ["MobileFilterBar", MobileFilterBar],
])("%s: строки списка по набранному", (_, Bar) => {
  function shownFor(typed: string, selected: string[] = []) {
    render(<Bar filters={filters} selected={{ authorIds: selected }} onSelectionChange={vi.fn()} onClearAll={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /▾|✕/ }));
    fireEvent.change(screen.getByPlaceholderText("Поиск..."), { target: { value: typed } });
    return screen.queryAllByRole("checkbox").map((box) => box.closest("label")?.textContent);
  }

  it("набранное с «е» находит «ё»", () => {
    expect(shownFor("СЕМЕН")).toEqual(["Семёнова"]);
  });

  it("набранное с «ё» находит «е»", () => {
    expect(shownFor("тёрн")).toEqual(["Терн"]);
  });

  // Три следующих зелёные и до правки; ловят отбор, где пустой ввод не подходит ни к чему, пробелы отброшены
  // или потерян порядок «выбранные впереди».
  it("пустой ввод показывает все строки в прежнем порядке", () => {
    expect(shownFor("")).toEqual(["Семёнова", "Терн", "Гомер"]);
  });

  it("выбранные стоят впереди, остальные — в прежнем порядке", () => {
    expect(shownFor("", ["3"])).toEqual(["Гомер", "Семёнова", "Терн"]);
  });

  it("пробел набранного не отбрасывается", () => {
    expect(shownFor("терн ")).toEqual([]);
  });
});

// Зелёные и до правки; ловят перепутанные виды выбранной и невыбранной пилюли.
describe.each([
  ["FilterBar", FilterBar],
  ["MobileFilterBar", MobileFilterBar],
])("%s: вид пилюли", (_, Bar) => {
  it.each([
    [["3"], LOOKS.selectedPill],
    [[], LOOKS.unselectedPill],
  ])("выбрано %j", (selected, look) => {
    render(<Bar filters={filters} selected={{ authorIds: selected }} onSelectionChange={vi.fn()} onClearAll={vi.fn()} />);
    expect(lookOf(screen.getByRole("button", { name: /▾|✕/ }))).toEqual(look);
  });
});
