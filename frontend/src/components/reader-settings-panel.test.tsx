// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DEFAULT_DESKTOP_TAP_ZONES, DEFAULT_PDF_TAP_ZONES, DEFAULT_SETTINGS } from "../constants/reader-defaults";
import type { DesktopTapZones } from "../types/reader-settings";
import ReaderSettingsPanel from "./reader-settings-panel";

const changedZones: DesktopTapZones = {
  topLeft: "next", bottomLeft: "next", topCenter: "prev", bottomCenter: "next", topRight: "prev", bottomRight: "prev",
};

describe("зоны нажатия", () => {
  // Зелёный и до правки; ловит перепутанные стандартные зоны книги и PDF.
  it.each([
    ["desktopTapZones", DEFAULT_DESKTOP_TAP_ZONES],
    ["pdfTapZones", DEFAULT_PDF_TAP_ZONES],
  ] as const)("«Сбросить» возвращает стандартные: %s", (key, standard) => {
    const onChange = vi.fn();
    const settings = { ...DEFAULT_SETTINGS, desktopTapZones: changedZones, pdfTapZones: changedZones };
    render(<ReaderSettingsPanel settings={settings} onChange={onChange} hideStyles tapZonesKey={key} />);
    fireEvent.click(screen.getByRole("button", { name: "Сбросить" }));
    expect(onChange.mock.calls).toEqual([[{ ...settings, [key]: standard }]]);
  });
});
