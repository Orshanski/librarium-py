// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import ReaderLoadingScreen from "@/components/ReaderLoadingScreen";
import { formatSize } from "./format-size";

// Та же таблица — в `backend/tests/test_file_size.py`: на странице и в отказе сервера размер один.
const SIZES: [number, string][] = [
  [0, "0 КБ"],
  [512, "1 КБ"],
  [2560, "3 КБ"],
  [500 * 1024, "500 КБ"],
  [1048576, "1.0 МБ"],
  [1310720, "1.3 МБ"],
  [2_500_000, "2.4 МБ"],
];

describe("Размер файла на экране", () => {
  it.each(SIZES)("%i байт — %s", (bytes, text) => {
    expect(formatSize(bytes)).toBe(text);
  });

  it.each(SIZES)("экран открытия книги: %i байт — %s", (bytes, text) => {
    render(<ReaderLoadingScreen loadProgress={{ percent: -1, bytes }} />);
    expect(screen.getByText(`Загрузка книги... ${text}`)).toBeInTheDocument();
  });
});
