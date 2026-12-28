// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { renderWithProviders } from "@/test/render";
import DesktopPdfReaderPage from "./desktop/DesktopPdfReaderPage";
import DesktopReaderPage from "./desktop/DesktopReaderPage";
import MobileReaderPage from "./mobile/MobileReaderPage";

const loaded = vi.hoisted(() => ({ blob: new Blob(["broken"]) }));

vi.mock("@/hooks/useBookLoader", () => ({
  useBookLoader: () => ({ bookBlob: loaded.blob, bookTitle: "", loading: false, loadProgress: { percent: 0, bytes: 0 }, error: null }),
}));

// Файл не разбирается: читалка сообщает об этом странице.
function BrokenReader({ callbacks }: { callbacks: { onOpenFailed?: (err: unknown) => void } }) {
  useEffect(() => callbacks.onOpenFailed?.(new Error("File type not supported")), []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
vi.mock("@/components/ebook-reader", () => ({ default: BrokenReader }));
vi.mock("@/components/pdf-reader", () => ({ default: BrokenReader }));

describe("книга скачалась, но не открылась", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ["EPUB и FB2", <DesktopReaderPage key="d" />, "epub"],
    ["EPUB и FB2 на телефоне", <MobileReaderPage key="m" />, "epub"],
    ["PDF", <DesktopPdfReaderPage key="p" />, "pdf"],
  ])("%s: сказано, а не вечное «Открытие книги...»", async (_name, page, format) => {
    renderWithProviders(
      <Routes><Route path="/book/:id/read/:format" element={page} /></Routes>,
      { initialEntries: [`/book/7/read/${format}`] },
    );
    expect(await screen.findByText("Не удалось открыть книгу. Неизвестная ошибка")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Назад" })).toBeInTheDocument();
    expect(screen.queryByText("Открытие книги...")).toBeNull();
  });
});
