// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import AuthorDetail from "./author-detail";
import type { Book } from "../types";

const BOOK: Book = {
  id: 42,
  title: "Азазель",
  authors: [{ id: 1, name: "Акунин" }],
  tags: [],
  series: null,
  seriesNumber: null,
  coverPath: "",
  rating: null,
  isRead: false,
};

const SERIES_BOOK: Book = {
  ...BOOK,
  id: 43,
  title: "Турецкий гамбит",
  series: { id: 9, name: "Фандорин" },
  seriesNumber: 2,
};

describe("AuthorDetail", () => {
  it("книга без номера стоит в серии перед номером 0", () => {
    const numbered = (id: number, title: string, seriesNumber: number | null) => ({ ...SERIES_BOOK, id, title, seriesNumber });
    renderWithProviders(
      <AuthorDetail
        author={{ id: 1, name: "Акунин", bookCount: 4, tags: [] }}
        books={[numbered(1, "Вторая", 2), numbered(2, "Нулевая", 0), numbered(3, "Без номера", null), numbered(4, "Первая", 1)]}
        offlineBookIds={new Set()}
        bookLinkState={{ origin: { type: "author", url: "/authors/1", label: "Акунин" } }}
      />,
    );
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(
      ["/book/3", "/book/2", "/book/4", "/book/1"],
    );
  });

  it("помечает книги, сохранённые офлайн", () => {
    renderWithProviders(
      <AuthorDetail
        author={{ id: 1, name: "Акунин", bookCount: 2, tags: [] }}
        books={[BOOK, SERIES_BOOK]}
        offlineBookIds={new Set([42, 43])}
        bookLinkState={{ origin: { type: "author", url: "/authors/1", label: "Акунин" } }}
      />,
    );

    // Две ветки отрисовки: книга вне серий и книга внутри секции серии.
    // Прошлая версия теста давала обеим книгам series: null и вторую ветку не проходила.
    expect(screen.getByText("Фандорин")).toBeInTheDocument();
    expect(screen.getByText("Вне серий")).toBeInTheDocument();
    expect(screen.getAllByTestId("cover-offline-badge")).toHaveLength(2);
  });
});
