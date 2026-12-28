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
