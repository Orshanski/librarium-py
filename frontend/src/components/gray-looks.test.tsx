// @vitest-environment jsdom
import type { ReactElement } from "react";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { LOOKS, lookOf } from "@/test/looks";
import { setupMobileViewport, teardownViewport } from "@/test/mobile-viewport";
import { server } from "@/test/msw/server";
import { renderWithProviders } from "@/test/render";
import SimilarBooksPage from "../pages/SimilarBooksPage";
import type { BookDetail as BookDetailType } from "../types";
import NewUserForm from "./admin/NewUserForm";
import BookDetail from "./book-detail";
import BookEditForm from "./book-edit-form";
import ConfirmDialog from "./confirm-dialog";
import MobilePageHeader from "./mobile/mobile-page-header";
import SortSelect from "./sort-select";
import UploadActions from "./upload-form/UploadActions";

const book: BookDetailType = {
  id: 7, title: "Дюна", authors: [{ id: 1, name: "Герберт" }], series: null, seriesNumber: null, rating: null,
  isRead: false, coverPath: "/api/covers/7", sortTitle: null, description: null, language: "ru", publisher: null,
  pubDate: null, tags: [{ id: 1, name: "фантастика" }],
  addedAt: "2024-01-01T00:00:00Z", updatedAt: "2024-01-01T00:00:00Z",
};
const upload = {
  allSaved: false, saving: false, uploading: false, readyCount: 0, saveDisabledExtra: false,
  onSave: vi.fn(), onCancel: vi.fn(), onResetSaved: vi.fn(),
};
const sortOptions = [{ key: "title", label: "По названию" }];
const button = (name: string) => screen.findByRole("button", { name });

// Вид прежний, тесты зелёные и до правки; ловят место, взявшее соседний вид.
describe("обычная кнопка: без фона, серая рамка", () => {
  it.each<[string, ReactElement, string]>([
    ["подтверждение", <ConfirmDialog message="Удалить?" onConfirm={vi.fn()} onCancel={vi.fn()} />, "Отмена"],
    ["загрузка", <UploadActions {...upload} saved={false} />, "Отменить всё"],
    ["загрузка кончилась", <UploadActions {...upload} saved />, "В каталог"],
    ["правка книги", (
      <BookEditForm book={book} formats={[]} isbn={null} onSave={vi.fn()}
        options={{ authors: [], series: [], tags: [], languages: [], publishers: [] }} />
    ), "Отмена"],
  ])("%s", async (_, element, name) => {
    renderWithProviders(element);
    expect(lookOf(await button(name))).toEqual(LOOKS.unselectedButton);
  });

  it("новый пользователь", async () => {
    renderWithProviders(<NewUserForm onCreate={vi.fn()} />);
    fireEvent.click(await button("+ Добавить пользователя"));
    expect(lookOf(await button("Отмена"))).toEqual(LOOKS.unselectedButton);
  });

  it("похожие книги не загрузились", async () => {
    server.use(
      http.get("/api/books/42", () => HttpResponse.json({ detail: "Not found" }, { status: 404 })),
      http.get("/api/books/42/similar", () => HttpResponse.json({ books: [], source: "litres", error: null })),
    );
    renderWithProviders(
      <Routes><Route path="/similar/:id" element={<SimilarBooksPage />} /></Routes>,
      { initialEntries: ["/similar/42"] },
    );
    expect(lookOf(await button("Попробовать снова"))).toEqual(LOOKS.unselectedButton);
  });
});

describe("невыбранная пилюля: светлый фон, серая рамка", () => {
  it.each<[string, ReactElement]>([
    ["сортировка на компьютере", <SortSelect options={sortOptions} value="title" onChange={vi.fn()} />],
    ["сортировка на телефоне", <MobilePageHeader title="Каталог" sortOptions={sortOptions} sortValue="title" onSortChange={vi.fn()} />],
  ])("%s, со стрелкой", async (_, element) => {
    renderWithProviders(element);
    const select = await screen.findByRole("combobox");
    expect(lookOf(select)).toEqual(LOOKS.unselectedPill);
    expect(select.style.backgroundImage).toContain("svg");
    expect(select.style.backgroundRepeat).toBe("no-repeat");
  });

  describe.each([
    ["компьютер", () => {}],
    ["телефон", setupMobileViewport],
  ])("жанр на странице книги: %s", (_, setup) => {
    beforeEach(() => { setup(); });
    afterEach(() => { teardownViewport(); });

    it("вид пилюли", async () => {
      renderWithProviders(
        <BookDetail book={book} seriesBooks={[]} offlineSeriesBookIds={new Set()} formats={[]} isbn={null}
          bookOrigin={{ type: "catalog", url: "/", label: "Каталог" }} />,
      );
      expect(lookOf(await screen.findByText("фантастика"))).toEqual(LOOKS.unselectedPill);
    });
  });
});
