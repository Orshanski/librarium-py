// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse, delay } from "msw";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "@/test/msw/server";
import { LOOKS, lookOf } from "@/test/looks";
import { renderWithProviders } from "@/test/render";
import MetadataSearch from "./metadata-search";

const mockResults = [
  {
    title: "Война и мир",
    authors: "Лев Толстой",
    description: "Великий роман",
    publisher: "Азбука",
    pubDate: "2020",
    isbn: "978-5-389-07482-5",
    tags: "классика, проза",
    source: "litres",
    coverUrl: "https://example.com/cover1.jpg",
  },
  {
    title: "Преступление и наказание",
    authors: "Фёдор Достоевский",
    description: "Психологический роман",
    publisher: "Эксмо",
    pubDate: "2019",
    isbn: "978-5-04-101234-0",
    tags: "классика",
    source: "litres",
    coverUrl: "",
  },
];

describe("MetadataSearch", () => {
  // Зелёный и до правки; ловит невыбранный источник, взявший общий цвет текста, и неотличимый выбранный.
  it("выбранный источник — золотая пилюля, у невыбранного вид свой", () => {
    renderWithProviders(<MetadataSearch query="Толстой" onApply={vi.fn()} onClose={vi.fn()} />);
    expect(lookOf(screen.getByRole("button", { name: /^✓/ }))).toEqual(LOOKS.selectedPill);
    expect(lookOf(screen.getByRole("button", { name: "Google Books" }))).toEqual(LOOKS.unselectedSource);
  });

  it("happy path: search returns 2 results — title and author are visible", async () => {
    const user = userEvent.setup();

    server.use(
      http.get("/api/metadata/search", () =>
        HttpResponse.json({ results: mockResults }),
      ),
    );

    renderWithProviders(
      <MetadataSearch
        query="Толстой"
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Поиск/i }));

    await waitFor(() => {
      expect(screen.getByText("Война и мир")).toBeInTheDocument();
    });
    expect(screen.getByText("Преступление и наказание")).toBeInTheDocument();
    expect(screen.getByText(/Лев Толстой/)).toBeInTheDocument();
  });

  it("HTTP 500 from /api/metadata/search → error message shown, no crash", async () => {
    const user = userEvent.setup();

    server.use(
      http.get("/api/metadata/search", () =>
        HttpResponse.json({ detail: "Internal Server Error" }, { status: 500 }),
      ),
    );

    renderWithProviders(
      <MetadataSearch
        query="test"
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Поиск/i }));

    await waitFor(() => {
      expect(screen.getByText("Поиск не удался. Ошибка на сервере")).toBeInTheDocument();
    });

    // No result items visible
    expect(screen.queryByText("Война и мир")).not.toBeInTheDocument();
  });

  it("rapid provider toggle while in-flight: AbortController discards stale, no AbortError in UI (930)", async () => {
    // Mirror the pattern from smart-filter-bar.test.tsx "rapid dependency changes" test.
    // Scenario:
    //   1. Initial search completes (litres) → results shown.
    //   2. User toggles Google Books → refetch starts (slow).
    //   3. User immediately toggles Google Books back off → old fetch aborted, new fetch starts (fast).
    //   4. Only the final (fast) results appear; stale slow results must not appear; no error in UI.
    const user = userEvent.setup();
    let requestCount = 0;

    server.use(
      http.get("/api/metadata/search", async ({ request }) => {
        requestCount += 1;
        const providers = new URL(request.url).searchParams.get("providers") || "";
        if (requestCount === 1) {
          // Initial search — fast, litres only
          return HttpResponse.json({
            results: [
              {
                title: "Начальный результат",
                authors: "Автор",
                description: "",
                publisher: "",
                pubDate: "",
                isbn: "",
                tags: "",
                source: "litres",
                coverUrl: "",
              },
            ],
          });
        }
        if (providers.includes("google") && requestCount === 2) {
          // After first toggle — slow, should be aborted
          await delay(100);
          return HttpResponse.json({
            results: [
              {
                title: "Медленный результат",
                authors: "Медленный Автор",
                description: "",
                publisher: "",
                pubDate: "",
                isbn: "",
                tags: "",
                source: "litres,google",
                coverUrl: "",
              },
            ],
          });
        }
        // After second toggle — fast, litres only again
        return HttpResponse.json({
          results: [
            {
              title: "Быстрый результат",
              authors: "Быстрый Автор",
              description: "",
              publisher: "",
              pubDate: "",
              isbn: "",
              tags: "",
              source: "litres",
              coverUrl: "",
            },
          ],
        });
      }),
    );

    renderWithProviders(
      <MetadataSearch
        query="test"
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // Initial search
    await user.click(screen.getByRole("button", { name: /Поиск/i }));
    await waitFor(() => {
      expect(screen.getByText("Начальный результат")).toBeInTheDocument();
    });

    // Toggle Google Books on (starts slow in-flight request #2)
    await user.click(screen.getByRole("button", { name: /Google Books/i }));
    // Immediately toggle it back off (aborts request #2, starts fast request #3)
    await user.click(screen.getByRole("button", { name: /Google Books/i }));

    // Wait for fast result
    await waitFor(() => {
      expect(screen.getByText("Быстрый результат")).toBeInTheDocument();
    });

    // Give slow handler delay(100) a chance to elapse — stale must not leak
    await new Promise((r) => setTimeout(r, 150));

    expect(screen.queryByText("Медленный результат")).not.toBeInTheDocument();
    // No AbortError in UI
    expect(screen.queryByText(/Поиск не удался/)).not.toBeInTheDocument();
  });

  it("provider toggle: clicking a provider chip triggers refetch with updated providers= query", async () => {
    const user = userEvent.setup();
    const capturedUrls: string[] = [];

    server.use(
      http.get("/api/metadata/search", ({ request }) => {
        capturedUrls.push(request.url);
        return HttpResponse.json({ results: mockResults });
      }),
    );

    renderWithProviders(
      <MetadataSearch
        query="Толстой"
        onApply={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // Perform initial search
    await user.click(screen.getByRole("button", { name: /Поиск/i }));

    await waitFor(() => {
      expect(screen.getByText("Война и мир")).toBeInTheDocument();
    });

    // Click "Google Books" provider chip — triggers refetch with updated providers
    server.use(
      http.get("/api/metadata/search", ({ request }) => {
        capturedUrls.push(request.url);
        return HttpResponse.json({ results: [] });
      }),
    );

    await user.click(screen.getByRole("button", { name: /Google Books/i }));

    await waitFor(() => {
      // At least 2 requests captured (initial search + refetch after toggle)
      expect(capturedUrls.length).toBeGreaterThanOrEqual(2);
    });

    // The latest request should include both providers in the providers= param
    const lastUrl = capturedUrls[capturedUrls.length - 1];
    const params = new URL(lastUrl).searchParams.get("providers");
    expect(params).not.toBeNull();
    expect(params!.split(",")).toContain("litres");
    expect(params!.split(",")).toContain("google");
  });
});
