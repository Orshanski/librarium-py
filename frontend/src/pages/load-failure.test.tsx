// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { http, HttpResponse } from "msw";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes } from "react-router-dom";
import { server } from "@/test/msw/server";
import { renderWithProviders } from "@/test/render";
import { metadataCache } from "@/cache";
import { SidebarContent } from "@/components/sidebar";
import AuthorPage from "./AuthorPage";
import AuthorsPage from "./AuthorsPage";
import BookEditPage from "./BookEditPage";
import BookPage from "./BookPage";
import CatalogPage from "./CatalogPage";
import RecapPage from "./RecapPage";
import SeriesListPage from "./SeriesListPage";
import SeriesPage from "./SeriesPage";
import ShelfPage from "./ShelfPage";
import SimilarBooksPage from "./SimilarBooksPage";
import TagPage from "./TagPage";

interface Case {
  name: string;
  page: ReactElement;
  route: string;
  request: string;
  /** Что страница говорила бы вместо сбоя: такого нет или ничего не нашлось. */
  untrue: RegExp;
}

const CASES: Case[] = [
  { name: "каталог", page: <CatalogPage />, route: "/", request: "/api/books", untrue: /Ничего не найдено/ },
  { name: "авторы", page: <AuthorsPage />, route: "/authors", request: "/api/authors", untrue: /не найдены/ },
  { name: "серии", page: <SeriesListPage />, route: "/series", request: "/api/series", untrue: /Ничего не найдено/ },
  { name: "книга", page: <BookPage />, route: "/x/:id", request: "/api/books/42", untrue: /не найдена/ },
  { name: "правка", page: <BookEditPage />, route: "/x/:id", request: "/api/books/42", untrue: /не найдена/ },
  { name: "рекап", page: <RecapPage />, route: "/x/:id", request: "/api/books/42", untrue: /не найден/ },
  { name: "автор", page: <AuthorPage />, route: "/x/:id", request: "/api/authors/42", untrue: /не найден/ },
  { name: "серия", page: <SeriesPage />, route: "/x/:id", request: "/api/series/42", untrue: /не найден/ },
  { name: "жанр", page: <TagPage />, route: "/x/:id", request: "/api/tags/42", untrue: /не найден/ },
  { name: "полка", page: <ShelfPage />, route: "/x/:id", request: "/api/shelves/42", untrue: /не найден|нет книг/ },
];

function failing(request: string, response: () => Response) {
  server.use(
    http.get("/api/filter-options/:key", () => HttpResponse.json({ authors: [], series: [], tags: [], languages: [] })),
    http.get("/api/publishers", () => HttpResponse.json({ publishers: [] })),
    http.get(request, response),
  );
}

function open(page: ReactElement, route: string) {
  renderWithProviders(
    <Routes><Route path={route} element={page} /></Routes>,
    { initialEntries: [route.replace(":id", "42")] },
  );
}

beforeEach(() => {
  metadataCache.clear();
});

describe.each(CASES)("$name не загрузилась", ({ page, route, request, untrue }) => {
  it("сказано, что не вышло и почему", async () => {
    failing(request, () => HttpResponse.error());
    open(page, route);
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Не удалось загрузить\. Нет связи с сервером$/);
    expect(screen.queryByText(untrue)).toBeNull();
  });
});

describe("остальные места загрузки", () => {
  // Зелёный и до правки; ловит сообщение, оставшееся на экране после удачной загрузки.
  it("каталог загрузился с другим порядком — сообщения о сбое больше нет", async () => {
    failing("/api/books", () => HttpResponse.error());
    renderWithProviders(
      <><Link to="/?sort=title">иначе</Link><Routes><Route path="/" element={<CatalogPage />} /></Routes></>,
      { initialEntries: ["/"] },
    );
    await screen.findByRole("alert");
    server.use(http.get("/api/books", () => HttpResponse.json({
      books: [{ id: 1, title: "Dune", authors: [], coverPath: "", rating: null, isRead: false }], hasMore: false,
    })));
    await userEvent.click(screen.getByRole("link", { name: "иначе" }));
    expect(await screen.findByText("Dune")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("текст рекапа", async () => {
    failing("/api/books/42/recap", () => new HttpResponse(null, { status: 500 }));
    server.use(http.get("/api/books/42", () => HttpResponse.json({
      book: { id: 42, title: "Dune", authors: [], coverPath: "", recapPath: "/api/books/42/recap" },
      files: [], identifiers: [],
    })));
    open(<RecapPage />, "/x/:id");
    expect(await screen.findByText("Не удалось загрузить. Ошибка на сервере")).toBeInTheDocument();
  });

  it("полки в боковой панели", async () => {
    failing("/api/shelves", () => HttpResponse.error());
    renderWithProviders(<SidebarContent />);
    expect(await screen.findByText("Не удалось загрузить полки. Нет связи с сервером")).toBeInTheDocument();
  });

  it.each([
    ["сеть", () => HttpResponse.error(), "Нет связи с сервером"],
    ["Литрес", () => HttpResponse.json({ books: [], source: "litres", error: "service_unavailable" }), "Сервис Litres недоступен"],
  ])("похожие книги: %s", async (_name, response, reason) => {
    failing("/api/books/42/similar", response);
    server.use(http.get("/api/books/42", () => HttpResponse.json({
      book: { id: 42, title: "Dune", authors: [], coverPath: "" }, files: [], identifiers: [],
    })));
    open(<SimilarBooksPage />, "/x/:id");
    expect(await screen.findByText(`Не удалось загрузить рекомендации. ${reason}`)).toBeInTheDocument();
  });
});
