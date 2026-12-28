// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import FilterBar from "./filter-bar";
import type { FilterConfig } from "./filter-options";
import MobileFilterBar from "./mobile/mobile-filter-bar";

const options = [{ id: 1, name: "Один" }, { id: 2, name: "Два" }, { id: 3, name: "Три" }];
const filters: FilterConfig[] = [
  { key: "a", label: "Автор", options },
  { key: "s", label: "Серия", options: [{ id: 4, name: "Четыре" }, { id: 5, name: "Пять" }] },
];

// Зелёные и до правки; ловят потерю при сведении двух панелей: стрелка без предела, лишняя подсветка,
// список, не закрытый или закрытый нажатием внутри, неверная подпись.
describe.each([
  ["FilterBar", FilterBar],
  ["MobileFilterBar", MobileFilterBar],
])("%s: список фильтра", (_, Bar) => {
  const changes = vi.fn();
  const cleared = vi.fn();

  function show(initial: string[] = []) {
    changes.mockClear();
    cleared.mockClear();
    function Harness() {
      const [selected, setSelected] = useState<Record<string, string[]>>({ a: initial });
      return (
        <>
          <span>мимо</span>
          <Bar
            filters={filters}
            selected={selected}
            onSelectionChange={(key, values) => { changes(key, values); setSelected({ ...selected, [key]: values }); }}
            onClearAll={() => { cleared(); setSelected({}); }}
          />
        </>
      );
    }
    render(<Harness />);
  }

  const chip = (name: string) => screen.getByRole("button", { name: new RegExp(name) });
  const press = (element: Element) => {
    fireEvent.pointerDown(element);
    fireEvent.mouseDown(element);
    fireEvent.click(element);
  };
  const field = () => screen.queryByPlaceholderText("Поиск...");
  const key = (name: string) => fireEvent.keyDown(field()!, { key: name });
  const highlighted = () =>
    screen.queryAllByRole("checkbox")
      .map((box) => box.closest("label")!)
      .filter((label) => label.style.backgroundColor !== "transparent")
      .map((label) => label.textContent);

  it("стрелки ходят по строкам и упираются в края", () => {
    show();
    press(chip("Автор"));
    expect(highlighted()).toEqual([]);
    key("ArrowUp");
    expect(highlighted()).toEqual(["Один"]);
    key("ArrowDown");
    key("ArrowDown");
    key("ArrowDown");
    expect(highlighted()).toEqual(["Три"]);
    key("ArrowUp");
    expect(highlighted()).toEqual(["Два"]);
  });

  it("Enter отмечает подсвеченную, повторный выбор снимает", () => {
    show();
    press(chip("Автор"));
    key("Enter");
    expect(changes).not.toHaveBeenCalled();
    key("ArrowDown");
    key("ArrowDown");
    key("Enter");
    expect(changes).toHaveBeenLastCalledWith("a", ["2"]);
    expect(highlighted()).toEqual([]);
    press(screen.getByRole("checkbox", { name: "Два" }));
    expect(changes).toHaveBeenLastCalledWith("a", []);
  });

  it("набор снимает подсветку, Escape закрывает и забывает набранное", () => {
    show();
    press(chip("Автор"));
    key("ArrowDown");
    fireEvent.change(field()!, { target: { value: "т" } });
    expect(highlighted()).toEqual([]);
    key("Escape");
    expect(field()).toBeNull();
    press(chip("Автор"));
    expect(field()).toHaveValue("");
  });

  it("своя кнопка открывает и закрывает, в другом фильтре поле пустое", () => {
    show();
    press(chip("Автор"));
    fireEvent.change(field()!, { target: { value: "т" } });
    press(chip("Автор"));
    expect(field()).toBeNull();
    press(chip("Автор"));
    fireEvent.change(field()!, { target: { value: "т" } });
    press(chip("Серия"));
    expect(field()).toHaveValue("");
    expect(screen.getByRole("checkbox", { name: "Пять" })).toBeInTheDocument();
  });

  it("наведение подсвечивает строку, стрелки идут от неё, Enter отмечает подсвеченную", () => {
    show();
    press(chip("Автор"));
    fireEvent.mouseEnter(screen.getByText("Два").closest("label")!);
    expect(highlighted()).toEqual(["Два"]);
    key("ArrowDown");
    expect(highlighted()).toEqual(["Три"]);
    key("ArrowUp");
    key("ArrowUp");
    expect(highlighted()).toEqual(["Один"]);
    fireEvent.mouseEnter(screen.getByText("Три").closest("label")!);
    key("Enter");
    expect(changes).toHaveBeenLastCalledWith("a", ["3"]);
  });

  it("нажатие внутри списка его не закрывает, мимо — закрывает", () => {
    show();
    press(chip("Автор"));
    fireEvent.pointerDown(field()!);
    fireEvent.mouseDown(field()!);
    expect(field()).not.toBeNull();
    press(screen.getByText("мимо"));
    expect(field()).toBeNull();
  });

  it("«✕» снимает фильтр и закрывает список", () => {
    show(["1"]);
    press(chip("Один"));
    press(screen.getByText("✕"));
    expect(changes).toHaveBeenLastCalledWith("a", []);
    expect(field()).toBeNull();
  });

  it("«Сбросить все» сбрасывает и закрывает список", () => {
    show(["1"]);
    press(chip("Один"));
    fireEvent.click(screen.getByRole("button", { name: "Сбросить все" }));
    expect(cleared).toHaveBeenCalled();
    expect(field()).toBeNull();
  });

  it.each([
    [[], /^Автор▾$/],
    [["2"], /^Два✕$/],
    [["2", "3"], /^Два, Три✕$/],
    [["1", "2", "3"], /^3 выбрано✕$/],
    [["9"], /^9✕$/],
  ])("подпись кнопки при выбранных %j", (selected, name) => {
    show(selected);
    expect(screen.getByRole("button", { name })).toBeInTheDocument();
  });
});
