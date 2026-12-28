// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "@/test/msw/server";
import { renderWithProviders } from "@/test/render";
import { LocationProbe } from "@/test/location-probe";
import { metadataCache } from "@/cache";
import SeriesListPage from "./SeriesListPage";

describe("SeriesListPage", () => {
  beforeEach(() => {
    sessionStorage.clear();
    metadataCache.clear();
  });

  it("renders series names as links when data is fetched successfully", async () => {
    server.use(
      http.get("/api/series", () =>
        HttpResponse.json({
          series: [
            { id: 1, name: "Dune", authors: [{ id: 1, name: "Frank Herbert" }], bookCount: 6 },
            { id: 2, name: "Foundation", authors: [{ id: 2, name: "Isaac Asimov" }], bookCount: 7 },
          ],
          authors: [],
          tags: [],
          languages: [],
        })
      )
    );

    renderWithProviders(<SeriesListPage />);

    await waitFor(() => {
      expect(screen.getByText("Dune")).toBeInTheDocument();
    });

    expect(screen.getByText("Foundation")).toBeInTheDocument();

    // Series names should be links pointing to /series/:id
    const duneLink = screen.getByText("Dune").closest("a");
    expect(duneLink).not.toBeNull();
    expect(duneLink?.getAttribute("href")).toBe("/series/1");

    const foundationLink = screen.getByText("Foundation").closest("a");
    expect(foundationLink).not.toBeNull();
    expect(foundationLink?.getAttribute("href")).toBe("/series/2");
  });

  it("does not crash and stops loading when server returns 500", async () => {
    server.use(
      http.get("/api/series", () =>
        HttpResponse.json({ detail: "Internal server error" }, { status: 500 })
      )
    );

    renderWithProviders(<SeriesListPage />);

    // Loading indicator should appear initially then resolve
    await waitFor(
      () => {
        expect(screen.queryByText("Загрузка...")).not.toBeInTheDocument();
      },
      { timeout: 3000 }
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось загрузить. Ошибка на сервере");
  });

  it("uses cached series data on remount without refetch", async () => {
    let requestCount = 0;
    server.use(
      http.get("/api/series", () => {
        requestCount += 1;
        return HttpResponse.json({
          series: [
            { id: 1, name: "Dune", authors: [{ id: 1, name: "Frank Herbert" }], bookCount: 6 },
          ],
          authors: [],
          tags: [],
          languages: [],
        });
      })
    );

    const first = renderWithProviders(<SeriesListPage />);
    await waitFor(() => expect(screen.getByText("Dune")).toBeInTheDocument());
    first.unmount();

    renderWithProviders(<SeriesListPage />);

    expect(screen.getByText("Dune")).toBeInTheDocument();
    expect(requestCount).toBe(1);
  });

  it("«Сбросить все» снимает все фильтры за одно нажатие и перезапрашивает без них", async () => {
    const user = userEvent.setup();
    const urls: string[] = [];
    server.use(
      http.get("/api/series", ({ request }) => {
        urls.push(new URL(request.url).search);
        return HttpResponse.json({ series: [], authors: [], tags: [], languages: [] });
      }),
    );

    renderWithProviders(
      <>
        <LocationProbe />
        <SeriesListPage />
      </>,
      { initialEntries: ["/series?tagIds=26&language=ru"] },
    );
    await waitFor(() => expect(urls).toHaveLength(1));

    await user.click(await screen.findByText("Сбросить все"));

    expect(screen.getByTestId("loc").textContent).toBe("/series");
    await waitFor(() => expect(urls[urls.length - 1]).toBe(""));
  });

  it("окно «Удалить пустые» перечисляет серии в порядке страницы", async () => {
    server.use(
      http.get("/api/series", () =>
        HttpResponse.json({
          series: [
            { id: 1, name: "Торин", authors: [], bookCount: 0 },
            { id: 2, name: "Архив", authors: [], bookCount: 3 },
            { id: 3, name: "Великие романы", authors: [], bookCount: 0 },
          ],
        }),
      ),
    );

    renderWithProviders(<SeriesListPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Удалить пустые (2)" }));

    const dialog = screen.getByTestId("confirm-dialog-submit").parentElement!.parentElement!;
    const list = within(dialog).getByText("Торин").parentElement!;
    expect([...list.children].map((row) => row.textContent)).toEqual(["Великие романы", "Торин"]);
  });
});
