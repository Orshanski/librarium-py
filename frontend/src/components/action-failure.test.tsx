// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { http, HttpResponse } from "msw";
import { act, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { server } from "@/test/msw/server";
import { renderWithProviders } from "@/test/render";
import { metadataCache } from "@/cache";
import { useOfflineBookStatus } from "@/hooks/useOfflineBookStatus";
import ShelfPage from "@/pages/ShelfPage";
import type { Book, BookDetail as BookDetailType } from "@/types";
import * as storage from "@/utils/offline-storage";
import BookDetail from "./book-detail";
import BookReadDownloadButtons from "./book-read-download-buttons";
import BookShelfMenu from "./book-shelf-menu";
import EntityAdminPanel from "./entity-admin-panel";
import { SidebarContent } from "./sidebar";

vi.mock("@/utils/offline-storage", async (original) => ({
  ...(await original<typeof storage>()),
  hasOfflineBook: vi.fn().mockResolvedValue(false),
  removeOfflineBook: vi.fn(),
}));

const BOOK: BookDetailType = {
  id: 7, title: "Книга", authors: [], series: null, seriesNumber: null, rating: 3, isRead: false,
  coverPath: "/api/covers/7", sortTitle: null, description: null, language: "ru", publisher: null, pubDate: null,
  tags: [], addedAt: "", updatedAt: "",
};
const SHELVES = [{ id: 1, name: "Есть", isSystem: false }, { id: 2, name: "Нет", isSystem: false }];

let alert: MockInstance<typeof window.alert>;

beforeEach(() => {
  metadataCache.clear();
  alert = vi.spyOn(window, "alert").mockImplementation(() => {});
});

afterEach(() => alert.mockRestore());

const fail = () => HttpResponse.error();

async function expectSaid(failed: string) {
  await waitFor(() => expect(alert).toHaveBeenCalledWith(`${failed}. Нет связи с сервером`));
  expect(alert).toHaveBeenCalledTimes(1);
}

describe("автор, серия, жанр", () => {
  function open(entityType: "author" | "series" | "tag", bookCount: number) {
    const others = [{ id: 2, name: "Второй", authors: [], tags: [], bookCount: 1 }];
    server.use(
      http.get("/api/authors", () => HttpResponse.json({ authors: others })),
      http.get("/api/series", () => HttpResponse.json({ series: others })),
      http.get("/api/filter-options/tags", () => HttpResponse.json({ tags: others })),
      http.post("/api/:kind/1/merge", fail),
      http.delete("/api/:kind/1", fail),
    );
    const onDone = vi.fn();
    renderWithProviders(
      <EntityAdminPanel
        entityType={entityType} entityId={1} currentName="Первый" bookCount={bookCount}
        onRenamed={onDone} onMerged={onDone} onDeleted={onDone}
      />,
    );
    return onDone;
  }

  it.each(["author", "series", "tag"] as const)("%s: объединить", async (entityType) => {
    const onDone = open(entityType, 1);
    await userEvent.type(screen.getByPlaceholderText(/Найти/), "Вто");
    await userEvent.click(await screen.findByRole("button", { name: "Присоединить" }));
    await userEvent.click(screen.getByTestId("confirm-dialog-submit"));
    await expectSaid("Не удалось объединить");
    expect(onDone).not.toHaveBeenCalled();
  });

  it.each(["author", "series", "tag"] as const)("%s: удалить", async (entityType) => {
    const onDone = open(entityType, 0);
    await userEvent.click(screen.getByRole("button", { name: "Удалить" }));
    await userEvent.click(screen.getByTestId("confirm-dialog-submit"));
    await expectSaid("Не удалось удалить");
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe("полки", () => {
  async function openShelf() {
    server.use(
      http.get("/api/shelves/42", () => HttpResponse.json({
        shelf: { id: 42, name: "Полка", isSystem: false, systemCode: null }, books: [BOOK],
      })),
      http.delete("/api/shelves/42", fail),
      http.delete("/api/shelves/42/books/7", fail),
    );
    renderWithProviders(
      <Routes><Route path="/shelves/:id" element={<ShelfPage />} /></Routes>,
      { initialEntries: ["/shelves/42"] },
    );
    await screen.findByText("Полка");
  }

  it("удалить полку", async () => {
    await openShelf();
    await userEvent.click(screen.getByRole("button", { name: "Удалить полку" }));
    await userEvent.click(screen.getByTestId("confirm-dialog-submit"));
    await expectSaid("Не удалось удалить полку");
  });

  it("убрать книгу на странице полки", async () => {
    await openShelf();
    await userEvent.click(screen.getByRole("button", { name: "✕" }));
    await expectSaid("Не удалось убрать книгу с полки");
  });

  it("создать полку", async () => {
    server.use(http.get("/api/shelves", () => HttpResponse.json({ shelves: [] })), http.post("/api/shelves", fail));
    renderWithProviders(<SidebarContent />);
    await userEvent.click(await screen.findByRole("button", { name: /создать полку/i }));
    await userEvent.type(screen.getByPlaceholderText("Название..."), "Новая{enter}");
    await expectSaid("Не удалось создать полку");
    expect(screen.getByPlaceholderText("Название...")).toHaveValue("Новая");
  });

  it("открыть список полок книги", async () => {
    server.use(http.get("/api/shelves", fail));
    renderWithProviders(<BookShelfMenu bookId={7} compact={false} />);
    await userEvent.click(screen.getByRole("button", { name: /на полку/i }));
    await expectSaid("Не удалось загрузить полки");
  });

  // Зелёный и до правки; ловит сообщение о списке книги, с которой уже ушли.
  it("открыта уже другая книга — о прежней не сообщается", async () => {
    let answer = (_response: Response) => {};
    server.use(http.get("/api/shelves", () => new Promise<Response>((resolve) => { answer = resolve; })));
    const { rerender } = renderWithProviders(<BookShelfMenu bookId={7} compact={false} />);
    await userEvent.click(screen.getByRole("button", { name: /на полку/i }));
    rerender(<BookShelfMenu bookId={8} compact={false} />);
    await act(async () => {
      answer(HttpResponse.error());
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(alert).not.toHaveBeenCalled();
  });

  it.each([["Есть", "Не удалось убрать книгу с полки"], ["Нет", "Не удалось добавить книгу на полку"]])(
    "отметить полку «%s»", async (shelf, failed) => {
      server.use(
        http.get("/api/shelves", () => HttpResponse.json({
          shelves: SHELVES, bookShelves: [{ id: 1, hasBook: true }, { id: 2, hasBook: false }],
        })),
        http.post("/api/shelves/2/books", fail),
        http.delete("/api/shelves/1/books/7", fail),
      );
      renderWithProviders(<BookShelfMenu bookId={7} compact={false} />);
      await userEvent.click(screen.getByRole("button", { name: /на полку/i }));
      await userEvent.click(await screen.findByRole("checkbox", { name: shelf }));
      await expectSaid(failed);
    },
  );
});

describe("страница книги", () => {
  function openBook() {
    renderWithProviders(
      <BookDetail
        book={BOOK} seriesBooks={[]} offlineSeriesBookIds={new Set()} formats={[]} isbn={null}
        bookOrigin={{ type: "catalog", url: "/", label: "Каталог" }}
      />,
    );
  }

  it("оценить", async () => {
    server.use(http.put("/api/books/7/rating", fail));
    openBook();
    await userEvent.click(screen.getAllByText("★")[4]);
    await expectSaid("Не удалось сохранить оценку");
  });

  it("отметить прочитанной", async () => {
    server.use(http.put("/api/books/7/read", fail));
    openBook();
    await userEvent.click(screen.getByText(/не прочитано/i));
    await expectSaid("Не удалось сохранить отметку");
  });

  it("скачать файл", async () => {
    server.use(http.get("/api/books/7/download", fail));
    renderWithProviders(
      <BookReadDownloadButtons bookId={7} bookTitle="Книга" formats={[{ format: "FB2", size: "1 КБ" }]} readableFormats={[]} />,
    );
    await userEvent.click(screen.getByRole("button", { name: /Скачать FB2/ }));
    await expectSaid("Не удалось скачать книгу");
  });
});

describe("книга на устройстве", () => {
  const book = BOOK as Book;

  beforeEach(() => sessionStorage.setItem("librarium_pwa_debug", "1"));

  it("сохранить", async () => {
    const { result } = renderHook(() => useOfflineBookStatus(7));
    const noRoom = () => Promise.reject(new Error("нет места"));
    await act(() => result.current.toggleOffline(book, true, noRoom, async () => new Blob()));
    expect(alert).toHaveBeenCalledWith("Не удалось сохранить книгу на устройстве. Неизвестная ошибка");
    expect(result.current.loading).toBe(false);
  });

  it("убрать", async () => {
    vi.mocked(storage.hasOfflineBook).mockResolvedValueOnce(true);
    vi.mocked(storage.removeOfflineBook).mockRejectedValueOnce(new Error("хранилище закрыто"));
    const { result } = renderHook(() => useOfflineBookStatus(7));
    await waitFor(() => expect(result.current.hasOffline).toBe(true));
    await act(() => result.current.toggleOffline(book, true, async () => [], async () => new Blob()));
    expect(alert).toHaveBeenCalledWith("Не удалось убрать книгу с устройства. Неизвестная ошибка");
    expect(result.current.hasOffline).toBe(true);
  });
});
