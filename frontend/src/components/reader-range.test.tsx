// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { act, cleanup, render, screen, fireEvent } from "@testing-library/react";
import { DEFAULT_SETTINGS } from "../constants/reader-defaults";
import type { ReaderSettings } from "../types/reader-settings";
import MobileReaderToolbar from "./mobile/mobile-reader-toolbar";
import ReaderSettingsPanel from "./reader-settings-panel";

interface WindowProps {
  settings: ReaderSettings;
  onChange: (settings: ReaderSettings) => void;
}

function DesktopWindow({ settings, onChange }: Readonly<WindowProps>) {
  return <ReaderSettingsPanel settings={settings} onChange={onChange} />;
}

function MobileWindow({ settings, onChange }: Readonly<WindowProps>) {
  return (
    <MobileReaderToolbar
      bookTitle="Книга"
      fraction={0}
      tocItems={[]}
      currentTocHref=""
      settings={settings}
      onSettingsChange={onChange}
      onTocSelect={vi.fn()}
      onClose={vi.fn()}
    />
  );
}

const toggleMobile = () => { fireEvent.click(document.querySelectorAll("button[aria-expanded]")[1]); };
const leaveGeneralTab = () => { fireEvent.click(screen.getByRole("button", { name: "Зоны тапа" })); };

function moveSlider(index: number, value: string) {
  fireEvent.change(screen.getAllByRole("slider")[index], { target: { value } });
}

function wait(ms: number) {
  act(() => { vi.advanceTimersByTime(ms); });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe.each([
  ["компьютер", DesktopWindow, () => {}, leaveGeneralTab, ["12", "28"]],
  ["телефон", MobileWindow, toggleMobile, toggleMobile, ["14", "32"]],
])("ползунки настроек читалки: %s", (_, SettingsWindow, open, close, fontSizeLimits) => {
  function openWindow() {
    const onChange = vi.fn();
    function Reader() {
      const [settings, setSettings] = useState(DEFAULT_SETTINGS);
      return <SettingsWindow settings={settings} onChange={(next) => { onChange(next); setSettings(next); }} />;
    }
    render(<Reader />);
    open();
    return onChange;
  }

  const sliders = [
    [0, "18", "20", { fontSize: 20 }],
    [1, "1.8", "2", { lineSpacing: 2 }],
  ] as const;

  it.each([
    [0, "20", "Размер шрифта: 20px"],
    [1, "2", "Межстрочный интервал: 2.0"],
  ])("ползунок %d двигают — число в подписи меняется сразу", (index, value, label) => {
    openWindow();
    moveSlider(index, value);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  // Зелёный и до правки; ловит окно, получившее размеры другого.
  it("пределы размера шрифта у каждого окна свои, интервала — общие", () => {
    openWindow();
    const [size, spacing] = screen.getAllByRole("slider");
    expect([size.getAttribute("min"), size.getAttribute("max")]).toEqual(fontSizeLimits);
    expect([spacing.getAttribute("min"), spacing.getAttribute("max"), spacing.getAttribute("step")]).toEqual(["1", "2.5", "0.1"]);
  });

  // Зелёный и до правки; ловит ползунок, который отдаёт значение на каждом шаге.
  it.each(sliders)("ползунок %d двигают — значение отдаётся один раз, через 150 мс после последнего шага", (index, onTheWay, value, patch) => {
    const onChange = openWindow();
    moveSlider(index, onTheWay);
    wait(100);
    moveSlider(index, value);
    wait(149);
    expect(onChange).not.toHaveBeenCalled();
    wait(1);
    expect(onChange.mock.calls).toEqual([[{ ...DEFAULT_SETTINGS, ...patch }]]);
  });

  // На телефоне зелёный и до правки; ловит потерю значения вместе с ползунком.
  it.each(sliders)("ползунок %d сдвинули и сразу закрыли настройки — значение отдано один раз", (index, _onTheWay, value, patch) => {
    const onChange = openWindow();
    moveSlider(index, value);
    close();
    expect(screen.queryByRole("slider")).toBeNull();
    wait(1000);
    expect(onChange.mock.calls).toEqual([[{ ...DEFAULT_SETTINGS, ...patch }]]);
  });

  it("книгу закрыли сразу после ползунка — значение отдано", () => {
    const onChange = openWindow();
    moveSlider(0, "20");
    cleanup();
    expect(onChange.mock.calls).toEqual([[{ ...DEFAULT_SETTINGS, fontSize: 20 }]]);
  });

  it("за 150 мс тронули размер, интервал и тему — осталось всё", () => {
    const onChange = openWindow();
    moveSlider(0, "20");
    wait(50);
    moveSlider(1, "2");
    wait(50);
    fireEvent.click(screen.getByRole("button", { name: "Тёплая" }));
    wait(50);
    wait(50);
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, fontSize: 20, lineSpacing: 2, theme: "warm" });
  });
});
