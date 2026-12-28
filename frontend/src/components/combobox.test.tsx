// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Combobox from "./combobox";

afterEach(() => { vi.useRealTimers(); });

function openList() {
  vi.useFakeTimers();
  const view = render(<Combobox value="" onChange={vi.fn()} options={[{ value: "Фандорин" }]} />);
  fireEvent.focus(screen.getByRole("combobox"));
  expect(screen.getByRole("option")).toBeInTheDocument();
  fireEvent.blur(screen.getByRole("combobox"));
  return view;
}

// Две последние строки зелёные и до правки; ловят отбор, где пустой ввод не подходит ни к чему или пробелы отброшены.
it.each([
  ["СЕМЕН", ["Семёнова"]],
  ["тёрн", ["Терн"]],
  ["", ["Семёнова", "Терн"]],
  ["терн ", []],
])("набрано «%s» — в списке %j", (typed, shown) => {
  render(<Combobox value={typed} onChange={vi.fn()} options={[{ value: "Семёнова" }, { value: "Терн" }]} />);
  fireEvent.focus(screen.getByRole("combobox"));
  expect(screen.queryAllByRole("option").map((option) => option.textContent)).toEqual(shown);
});

// Два следующих зелёные и до правки; ловят потерю при переходе на useListHighlight: стрелка без предела,
// подсветка, не снятая новым значением, Enter не с той строкой, нет подсветки по наведению.
it("клавиши: открытие, ход по строкам, выбор, новое значение, закрытие", () => {
  const onSelect = vi.fn();
  const view = (value: string) => (
    <Combobox value={value} onChange={vi.fn()} onSelect={onSelect} options={[{ value: "Один" }, { value: "Одна" }]} />
  );
  const { rerender } = render(view(""));
  const input = screen.getByRole("combobox");
  const key = (name: string) => fireEvent.keyDown(input, { key: name });
  const highlighted = () => screen.queryAllByRole("option", { selected: true }).map((o) => o.textContent);

  key("ArrowDown");
  expect(highlighted()).toEqual([]);
  key("ArrowDown");
  key("ArrowDown");
  key("ArrowDown");
  expect(highlighted()).toEqual(["Одна"]);
  key("ArrowUp");
  key("ArrowUp");
  expect(highlighted()).toEqual(["Один"]);
  rerender(view("Од"));
  expect(highlighted()).toEqual([]);
  key("ArrowDown");
  key("Enter");
  expect(onSelect).toHaveBeenLastCalledWith("Один");
  expect(screen.queryByRole("listbox")).toBeNull();

  rerender(view("  Новое  "));
  key("ArrowDown");
  key("Enter");
  expect(onSelect).toHaveBeenLastCalledWith("Новое");

  rerender(view("Од"));
  key("ArrowDown");
  key("Escape");
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("наведение подсвечивает строку, стрелки идут от неё, Enter берёт подсвеченную", () => {
  const onSelect = vi.fn();
  render(
    <Combobox value="" onChange={vi.fn()} onSelect={onSelect} options={[{ value: "Один" }, { value: "Два" }, { value: "Три" }]} />,
  );
  const input = screen.getByRole("combobox");
  const highlighted = () => screen.queryAllByRole("option", { selected: true }).map((o) => o.textContent);

  fireEvent.focus(input);
  fireEvent.mouseEnter(screen.getByRole("option", { name: "Два" }));
  expect(highlighted()).toEqual(["Два"]);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(highlighted()).toEqual(["Три"]);
  fireEvent.keyDown(input, { key: "ArrowUp" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onSelect).toHaveBeenLastCalledWith("Два");
});

// Зелёный и до правки; ловит неполную, где таймер снимается раньше времени и список не закрывается.
it("поле потеряло фокус — список закрывается", () => {
  openList();
  act(() => { vi.advanceTimersByTime(150); });
  expect(screen.queryByRole("option")).toBeNull();
});

it("форму закрыли сразу после потери фокуса — отложенного закрытия списка не остаётся", () => {
  const { unmount } = openList();
  const before = vi.getTimerCount();
  unmount();
  expect(before).toBeGreaterThan(0);
  expect(vi.getTimerCount()).toBe(0);
});
