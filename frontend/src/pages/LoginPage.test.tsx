// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { metadataCache } from "@/cache";
import { readScrollEntries, writeScrollEntries } from "@/scroll/list-scroll-validity";
import { server } from "@/test/msw/server";
import { renderWithProviders } from "@/test/render";
import LoginPage from "./LoginPage";

describe("LoginPage — integration", () => {
  it("logs in with correct credentials", async () => {
    server.use(
      http.post("/api/auth/login", () =>
        HttpResponse.json({
          ok: true,
          user: {
            id: 1,
            username: "admin",
            displayName: "Admin",
            email: null,
            role: "admin",
          },
        })
      ),
      // After login, AuthProvider typically does getMe — mock it too.
      http.get("/api/auth/me", () =>
        HttpResponse.json({
          id: 1,
          username: "admin",
          displayName: "Admin",
          email: null,
          role: "admin",
        })
      )
    );

    renderWithProviders(<LoginPage />, { initialEntries: ["/login"] });

    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Имя пользователя/), "admin");
    await user.type(screen.getByPlaceholderText(/Пароль/), "admin123");
    const submit = screen.getByRole("button", { name: /Войти/ });
    await user.click(submit);

    // Settle-gate: button is disabled during the in-flight request (loading=true)
    // and re-enabled once the provider returns. Without waiting for that
    // transition the "no error" assertion below would pass trivially at t=0.
    await waitFor(() => expect(submit).not.toBeDisabled());

    // Error message must NOT appear on happy path.
    expect(screen.queryByText(/неверн|invalid|ошибка/i)).not.toBeInTheDocument();
  });

  it("вход стирает след прежнего человека, а отметки самой вкладки оставляет", async () => {
    metadataCache.set("books", "/", { books: [{ id: 1, isRead: true, rating: 5 }], hasMore: false });
    writeScrollEntries([{ url: "/", scrollTop: 100 }]);
    sessionStorage.setItem("librarium_cache_build_version", "7");
    sessionStorage.setItem("librarium_pwa_debug", "1");
    server.use(http.post("/api/auth/login", () => HttpResponse.json({
      ok: true, user: { id: 2, username: "reader", displayName: null, email: null, role: "reader" },
    })));
    renderWithProviders(
      <Routes><Route path="/login" element={<LoginPage />} /><Route path="/" element="Каталог" /></Routes>,
      { initialEntries: ["/login"] },
    );
    await userEvent.type(screen.getByPlaceholderText(/Имя пользователя/), "reader");
    await userEvent.type(screen.getByPlaceholderText(/Пароль/), "reader123");
    await userEvent.click(screen.getByRole("button", { name: /Войти/ }));
    await screen.findByText("Каталог");

    expect(metadataCache.get("books", "/")).toBeUndefined();
    expect(sessionStorage.getItem("librarium_metadata_cache_books")).toBeNull();
    expect(readScrollEntries()).toEqual([]);
    expect(sessionStorage.getItem("librarium_cache_build_version")).toBe("7");
    expect(sessionStorage.getItem("librarium_pwa_debug")).toBe("1");
  });

  it.each([
    ["неверный пароль", () => HttpResponse.json({ detail: "Invalid credentials" }, { status: 401 }), "Неверное имя пользователя или пароль"],
    ["много попыток", () => HttpResponse.json({ detail: "Too many login attempts, try again later" }, { status: 429 }), "Неверное имя пользователя или пароль"],
    ["сбой сервера", () => new HttpResponse("<html></html>", { status: 502 }), "Ошибка на сервере"],
    ["нет связи", () => HttpResponse.error(), "Нет связи с сервером"],
  ])("%s", async (_case, answer, text) => {
    server.use(http.post("/api/auth/login", answer));

    renderWithProviders(<LoginPage />, { initialEntries: ["/login"] });

    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/Имя пользователя/), "admin");
    await user.type(screen.getByPlaceholderText(/Пароль/), "wrong");
    await user.click(screen.getByRole("button", { name: /Войти/ }));

    // Inline error visible — не alert, не silent.
    expect(await screen.findByText(text)).toBeInTheDocument();
  });
});
