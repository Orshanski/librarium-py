// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "@/test/msw/server";
import { renderWithProviders } from "@/test/render";
import AdminPage from "./AdminPage";
import type { UpdateUserBody } from "../api/endpoints/admin";

const ADMIN_USER = {
  id: 1,
  username: "admin",
  displayName: "Test Admin",
  email: "admin@test.local",
  role: "admin" as const,
};

const READER_USER = {
  id: 2,
  username: "reader",
  displayName: "Test Reader",
  email: "reader@test.local",
  role: "reader" as const,
};

const DEFAULT_SETTINGS = {
  smtpHost: "",
  smtpPort: "587",
  smtpUser: "",
  smtpPass: "",
};

function setupDefaultHandlers() {
  server.use(
    http.get("/api/admin/users", () =>
      HttpResponse.json({ users: [ADMIN_USER, READER_USER] })
    ),
    http.get("/api/admin/settings", () =>
      HttpResponse.json(DEFAULT_SETTINGS)
    )
  );
}

describe("AdminPage", () => {
  beforeEach(() => {
    vi.spyOn(window, "alert").mockImplementation(() => {});
  });

  describe("List users", () => {
    it("renders user list on mount", async () => {
      setupDefaultHandlers();
      renderWithProviders(<AdminPage />);

      await waitFor(() => {
        expect(screen.getAllByText("Test Admin").length).toBeGreaterThan(0);
        expect(screen.getByText("Test Reader")).toBeInTheDocument();
      });
    });

    it("shows admin role badge", async () => {
      setupDefaultHandlers();
      renderWithProviders(<AdminPage />);

      await waitFor(() => {
        expect(screen.getAllByText("admin").length).toBeGreaterThan(0);
      });
    });
  });

  describe("Create user", () => {
    it("adds new user to list on successful creation", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();

      server.use(
        http.post("/api/admin/users", () =>
          HttpResponse.json({ id: 3 })
        )
      );

      renderWithProviders(<AdminPage />);

      // Wait for page to load (reader user is only in the user list, not the header)
      await waitFor(() => screen.getByText("Test Reader"));

      // Open new user form
      await user.click(screen.getByText("+ Добавить пользователя"));

      // Fill in the form by placeholder
      const usernameInput = screen.getByPlaceholderText("username");
      const displayNameInput = screen.getByPlaceholderText("Как показывать");
      await user.type(usernameInput, "newuser");
      await user.type(displayNameInput, "New User");

      // Fill passwords (type=password inputs)
      const passwordInputs = document.querySelectorAll('input[type="password"]');
      await user.type(passwordInputs[0] as HTMLElement, "password123");
      await user.type(passwordInputs[1] as HTMLElement, "password123");

      // Click create button
      await user.click(screen.getByRole("button", { name: "Создать" }));

      await waitFor(() => {
        expect(screen.getByText("New User")).toBeInTheDocument();
      });
    });
  });

  describe("Delete user", () => {
    it("removes user from list on successful delete", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();

      server.use(
        http.delete("/api/admin/users/2", () =>
          HttpResponse.json({ ok: true })
        )
      );

      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Test Reader"));

      await user.click(screen.getByRole("button", { name: "Удалить" }));
      await waitFor(() => screen.getByText("Удалить пользователя?"));
      await user.click(screen.getByTestId("confirm-dialog-submit"));

      await waitFor(() => {
        expect(screen.queryByText("Test Reader")).not.toBeInTheDocument();
      });
    });

    it("hides Удалить for self even when self is a reader (verifies new condition, not stale role-based one)", async () => {
      // Сценарий, валидирующий именно смену условия с `role !== "admin"` на `id !== currentUserId`:
      // self (id=1) имеет роль reader. Под старым условием — кнопка БЫЛА бы видна (это
      // и был тот самый рассинхрон фронта и бэка). Под новым — должна быть скрыта.
      const SELF_READER = { id: 1, username: "admin", displayName: "Test Admin", email: "admin@test.local", role: "reader" as const };
      server.use(
        http.get("/api/admin/users", () =>
          HttpResponse.json({ users: [SELF_READER, READER_USER] })
        ),
        http.get("/api/admin/settings", () =>
          HttpResponse.json(DEFAULT_SETTINGS)
        )
        // /api/auth/me — дефолтный мок из handlers.ts возвращает id: 1
      );

      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Test Reader"));

      const deleteButtons = screen.getAllByRole("button", { name: "Удалить" });
      expect(deleteButtons).toHaveLength(1); // только у READER_USER (id=2), но не у self (id=1) с ролью reader
    });
  });

  describe("Update user", () => {
    it("updateUser: PUT body has correct shape when display name is saved", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();
      let capturedBody: UpdateUserBody | null = null;

      server.use(
        http.put("/api/admin/users/:id", async ({ request }) => {
          capturedBody = await request.json() as UpdateUserBody;
          return HttpResponse.json({ ok: true });
        })
      );

      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Test Reader"));

      // Open name edit for the reader user (only reader has "Имя" button visible alongside "Удалить")
      const nameButtons = screen.getAllByRole("button", { name: "Имя" });
      await user.click(nameButtons[nameButtons.length - 1]);

      // The edit panel opens — clear the field and type a new name
      await waitFor(() => screen.getByDisplayValue("Test Reader"));
      const nameInput = screen.getByDisplayValue("Test Reader");
      await user.clear(nameInput);
      await user.type(nameInput, "New Name");

      await user.click(screen.getByRole("button", { name: "Сохранить" }));

      await waitFor(() => {
        expect(capturedBody).toEqual({ displayName: "New Name" });
      });
    });
  });

  describe("Change role", () => {
    it("shows Роль button for non-self user with current role preselected", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();
      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Test Reader"));

      // Default currentUser.id = 1; READER_USER.id = 2 (non-self) — кнопка «Роль» видна.
      const roleButtons = screen.getAllByRole("button", { name: "Роль" });
      expect(roleButtons).toHaveLength(1);

      await user.click(roleButtons[0]);
      // В inline-блоке должен быть select со значением "reader"
      await waitFor(() => screen.getByRole("combobox"));
      const select = screen.getByRole("combobox") as HTMLSelectElement;
      expect(select.value).toBe("reader");
    });

    it("hides Роль button for self user", async () => {
      setupDefaultHandlers();
      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Test Reader"));

      // Default currentUser.id = 1; ADMIN_USER.id = 1 — у себя кнопки нет.
      const roleButtons = screen.queryAllByRole("button", { name: "Роль" });
      expect(roleButtons).toHaveLength(1); // только у READER_USER (id=2)
    });

    it("saves role change via PUT and updates badge", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();
      let capturedBody: { role?: string } | null = null;

      server.use(
        http.put("/api/admin/users/2", async ({ request }) => {
          capturedBody = await request.json() as { role?: string };
          return HttpResponse.json({ ok: true });
        })
      );

      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Test Reader"));

      await user.click(screen.getByRole("button", { name: "Роль" }));
      await waitFor(() => screen.getByRole("combobox"));

      await user.selectOptions(screen.getByRole("combobox"), "admin");
      await user.click(screen.getByRole("button", { name: "Сохранить" }));

      await waitFor(() => {
        expect(capturedBody).toEqual({ role: "admin" });
      });

      // Badge update: до клика exact-match "admin" встречается дважды
      // (ADMIN_USER.username "admin" + ADMIN_USER role badge "admin").
      // После saveRole(setUsers) — добавляется третий матч: READER_USER.badge стал "admin".
      // Если в реализации забыли setUsers — счётчик останется 2 → тест падает.
      await waitFor(() => {
        expect(screen.getAllByText("admin").length).toBeGreaterThanOrEqual(3);
      });
    });

    it("Enter saves role change", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();
      let capturedBody: { role?: string } | null = null;

      server.use(
        http.put("/api/admin/users/2", async ({ request }) => {
          capturedBody = await request.json() as { role?: string };
          return HttpResponse.json({ ok: true });
        })
      );

      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Test Reader"));

      await user.click(screen.getByRole("button", { name: "Роль" }));
      await waitFor(() => screen.getByRole("combobox"));

      // selectOptions фокусирует select, фокус остаётся на нём — Enter попадёт в onKeyDown.
      await user.selectOptions(screen.getByRole("combobox"), "admin");
      await user.keyboard("{Enter}");

      await waitFor(() => {
        expect(capturedBody).toEqual({ role: "admin" });
      });
    });

    it("Escape closes role edit without sending PUT", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();
      let putCalled = false;

      server.use(
        http.put("/api/admin/users/:id", () => {
          putCalled = true;
          return HttpResponse.json({ ok: true });
        })
      );

      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Test Reader"));

      await user.click(screen.getByRole("button", { name: "Роль" }));
      await waitFor(() => screen.getByRole("combobox"));
      // Явный focus на select перед Escape — autoFocus может слететь после клика по «Роль».
      await user.click(screen.getByRole("combobox"));
      await user.keyboard("{Escape}");

      // Inline-блок закрылся (combobox исчез)
      await waitFor(() => {
        expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
      });
      expect(putCalled).toBe(false);
    });

    it("shows alert on PUT failure", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();

      server.use(
        http.put("/api/admin/users/2", () =>
          HttpResponse.json({ detail: "Что-то пошло не так" }, { status: 400 })
        )
      );

      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Test Reader"));

      await user.click(screen.getByRole("button", { name: "Роль" }));
      await waitFor(() => screen.getByRole("combobox"));
      await user.selectOptions(screen.getByRole("combobox"), "admin");
      await user.click(screen.getByRole("button", { name: "Сохранить" }));

      await waitFor(() => {
        expect(globalThis.alert).toHaveBeenCalledWith("Не удалось сменить роль. Что-то пошло не так");
      });
    });
  });

  describe("Settings save", () => {
    it("keeps settings section populated when users load fails (independent error-path)", async () => {
      server.use(
        http.get("/api/admin/users", () => HttpResponse.json({ detail: "boom" }, { status: 500 })),
        http.get("/api/admin/settings", () => HttpResponse.json({ smtpHost: "smtp.example" })),
      );
      renderWithProviders(<AdminPage />);
      // Различающая проверка: старый Promise.all при падении users оставил бы настройки
      // пустыми (setSettings не вызывался). Независимые хуки — настройки заполнены.
      await waitFor(() => expect(screen.getByDisplayValue("smtp.example")).toBeInTheDocument());
    });
  });

  describe("SMTP test", () => {
    it("happy path: saves settings then calls smtp-test, shows ok status", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();

      server.use(
        http.put("/api/admin/settings", () => HttpResponse.json({ ok: true })),
        http.post("/api/admin/smtp-test", () => HttpResponse.json({ ok: true }))
      );

      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Проверить подключение"));

      await user.click(screen.getByRole("button", { name: "Проверить подключение" }));

      await waitFor(() => {
        expect(screen.getByText("Подключено")).toBeInTheDocument();
      });
    });

    it("error path: smtp-test 502 shows error message", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();

      server.use(
        http.put("/api/admin/settings", () => HttpResponse.json({ ok: true })),
        http.post("/api/admin/smtp-test", () =>
          HttpResponse.json(
            { detail: "Не удалось отправить тестовое письмо" },
            { status: 502 }
          )
        )
      );

      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Проверить подключение"));

      await user.click(screen.getByRole("button", { name: "Проверить подключение" }));

      await waitFor(() => {
        expect(
          screen.getByText("Не удалось отправить тестовое письмо")
        ).toBeInTheDocument();
      });
    });
  });

  describe("Settings save button", () => {
    it("is disabled until a setting changes, enabled after", async () => {
      setupDefaultHandlers();
      const user = userEvent.setup();
      renderWithProviders(<AdminPage />);
      await waitFor(() => screen.getByText("Проверить подключение"));

      const saveBtn = screen.getByRole("button", { name: /Сохранить настройки/ });
      expect(saveBtn).toBeDisabled();

      // изменение поля почты делает форму «грязной» → кнопка активируется
      await user.type(screen.getByPlaceholderText("smtp.gmail.com"), "smtp.test");
      expect(saveBtn).toBeEnabled();
    });
  });
});
