// @vitest-environment jsdom
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useAuth } from "@/auth";
import { LOOKS, lookOf } from "@/test/looks";
import { setupMobileViewport, teardownViewport } from "@/test/mobile-viewport";
import { server } from "@/test/msw/server";
import { renderWithProviders } from "@/test/render";
import DeleteEmptyButton from "./delete-empty-button";

const records = [
  { id: 1, name: "Кавана", bookCount: 0 },
  { id: 2, name: "Азимов", bookCount: 3 },
  { id: 3, name: "Кавана", bookCount: 0 },
];

/** Кто вошёл: отрицательную проверку можно делать только после ответа сервера. */
function SignedIn() {
  return <span>{useAuth().user?.username}</span>;
}

function signInAsReader() {
  server.use(http.get("/api/auth/me", () => (
    HttpResponse.json({ id: 2, username: "reader", displayName: null, email: null, role: "reader" })
  )));
}

function captureRequests(path: string) {
  const bodies: unknown[] = [];
  server.use(http.post(path, async ({ request }) => {
    bodies.push(await request.json());
    return HttpResponse.json({ ok: true });
  }));
  return bodies;
}

const openButton = () => screen.findByRole("button", { name: "Удалить пустые (2)" });
const confirmButton = () => screen.getByTestId("confirm-dialog-submit");

describe("кнопка «Удалить пустые»", () => {
  afterEach(() => {
    teardownViewport();
    vi.restoreAllMocks();
  });

  it("считает записи без книг и выглядит серой невыбранной", async () => {
    renderWithProviders(<DeleteEmptyButton kind="author" records={records} />);
    expect(lookOf(await openButton())).toEqual(LOOKS.unselectedButton);
  });

  it("не показывается, когда пустых нет", async () => {
    renderWithProviders(<><SignedIn /><DeleteEmptyButton kind="author" records={[records[1]]} /></>);
    await screen.findByText("admin");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("не показывается читателю", async () => {
    signInAsReader();
    renderWithProviders(<><SignedIn /><DeleteEmptyButton kind="author" records={records} /></>);
    await screen.findByText("reader");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("не показывается на телефоне", async () => {
    setupMobileViewport();
    renderWithProviders(<><SignedIn /><DeleteEmptyButton kind="author" records={records} /></>);
    await screen.findByText("admin");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    ["author", "/api/authors/delete-empty", "Удалить авторов без книг: 2? Это действие необратимо."],
    ["series", "/api/series/delete-empty", "Удалить серии без книг: 2? Это действие необратимо."],
  ] as const)("%s: окно со списком, удаляется показанное", async (kind, path, question) => {
    const bodies = captureRequests(path);
    renderWithProviders(<DeleteEmptyButton kind={kind} records={records} />);

    await userEvent.click(await openButton());
    expect(screen.getByText(question)).toBeInTheDocument();
    expect(screen.getAllByText("Кавана")).toHaveLength(2);
    expect(screen.queryByText("Азимов")).not.toBeInTheDocument();
    expect(bodies).toEqual([]);

    await userEvent.click(confirmButton());
    await waitFor(() => expect(bodies).toEqual([{ ids: [1, 3] }]));
    expect(screen.queryByText(question)).not.toBeInTheDocument();
  });

  it("список под окном обновился — окно и отправляемое прежние", async () => {
    const bodies = captureRequests("/api/authors/delete-empty");
    const view = renderWithProviders(<DeleteEmptyButton kind="author" records={records} />);
    await userEvent.click(await openButton());

    view.rerender(<DeleteEmptyButton kind="author" records={[]} />);

    expect(screen.getAllByText("Кавана")).toHaveLength(2);
    await userEvent.click(confirmButton());
    await waitFor(() => expect(bodies).toEqual([{ ids: [1, 3] }]));
  });

  it("«Отмена» закрывает окно и ничего не удаляет", async () => {
    const bodies = captureRequests("/api/authors/delete-empty");
    renderWithProviders(<DeleteEmptyButton kind="author" records={records} />);

    await userEvent.click(await openButton());
    await userEvent.click(screen.getByRole("button", { name: "Отмена" }));

    expect(screen.queryByTestId("confirm-dialog-submit")).not.toBeInTheDocument();
    expect(bodies).toEqual([]);
  });

  it("окно стоит вне шапки: иначе боковая панель окажется поверх затемнения", async () => {
    renderWithProviders(
      <div data-testid="header"><DeleteEmptyButton kind="author" records={records} /></div>,
    );
    await userEvent.click(await openButton());

    expect(within(screen.getByTestId("header")).queryByTestId("confirm-dialog-submit")).not.toBeInTheDocument();
    expect(confirmButton()).toBeInTheDocument();
  });

  it("пока идёт удаление, кнопка неактивна", async () => {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    server.use(http.post("/api/authors/delete-empty", async () => {
      await answered;
      return HttpResponse.json({ ok: true });
    }));
    renderWithProviders(<DeleteEmptyButton kind="author" records={records} />);

    await userEvent.click(await openButton());
    await userEvent.click(confirmButton());

    expect(await openButton()).toBeDisabled();
    answer();
    await waitFor(async () => expect(await openButton()).toBeEnabled());
  });

  it("отказ сервера показывается с причиной", async () => {
    const alerted = vi.spyOn(globalThis, "alert").mockImplementation(() => {});
    server.use(http.post("/api/authors/delete-empty", () => HttpResponse.json({ detail: "boom" }, { status: 500 })));
    renderWithProviders(<DeleteEmptyButton kind="author" records={records} />);

    await userEvent.click(await openButton());
    await userEvent.click(confirmButton());

    await waitFor(() => expect(alerted).toHaveBeenCalledWith("Не удалось удалить. Ошибка на сервере"));
    expect(await openButton()).toBeEnabled();
  });
});
