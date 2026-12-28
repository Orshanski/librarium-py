// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "@/test/msw/server";
import { renderWithProviders } from "@/test/render";
import { ProtectedRoute } from "@/auth";
import UploadForm from "./upload-form";
import type { SavedFiles, UploadMetadata, UploadResponse } from "@/api/endpoints/upload";

const EMPTY: UploadMetadata = {
  title: "", authors: "", series: "", seriesNumber: "", description: "",
  language: "", tags: "", publisher: "", pubDate: "", isbn: "",
};

type Upload = Partial<Omit<UploadResponse, "metadata">> & { title?: string };

function answerUploads(...answers: Array<Upload | { error: string }>) {
  let n = 0;
  server.use(http.post("/api/upload", () => {
    const answer = answers[n];
    n += 1;
    if ("error" in answer) return HttpResponse.json({ detail: answer.error }, { status: 400 });
    const { title = "Книга", ...rest } = answer;
    return HttpResponse.json({
      tempId: `t${n}`, format: "FB2", coverUrl: null, duplicate: null,
      metadata: { ...EMPTY, title }, ...rest,
    } satisfies UploadResponse);
  }));
}

type CreateBody = SavedFiles & { metadata: UploadMetadata };

function answerCreate(answer: (body: CreateBody, call: number) => Response | Promise<Response>) {
  const bodies: CreateBody[] = [];
  server.use(http.post("/api/books/create", async ({ request }) => {
    const body = await request.json() as CreateBody;
    bodies.push(body);
    return answer(body, bodies.length);
  }));
  return bodies;
}

const created = () => HttpResponse.json({ bookId: 100 });

/** Открывает страницу и загружает файлы по одному, дожидаясь ответа на каждый. */
async function openWith(...names: string[]) {
  const user = userEvent.setup();
  const { container } = renderWithProviders(<UploadForm />);
  for (const name of names) {
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, new File(["x"], name));
    await waitFor(() => expect(screen.queryByText(/%|обработка/)).not.toBeInTheDocument());
  }
  return { user, container };
}

const save = () => screen.getByRole("button", { name: /Сохранить всё/ });
const cards = () => screen.getAllByTestId("upload-group");

describe("Страница загрузки после «Сохранить»", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    server.use(http.delete("/api/uploads/:tempId", () => HttpResponse.json({ ok: true })));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("поле выбора файлов пропадает сразу и возвращается по «Загрузить ещё»", async () => {
    answerUploads({});
    let finish = () => {};
    answerCreate(() => new Promise<Response>((resolve) => { finish = () => resolve(created()); }));
    const { user } = await openWith("a.fb2");

    await user.click(save());
    expect(await screen.findByText("Сохраняется…")).toBeInTheDocument();
    expect(screen.queryByTestId("upload-dropzone")).not.toBeInTheDocument();

    finish();
    expect(await screen.findByText("Сохранена")).toBeInTheDocument();
    expect(screen.queryByTestId("upload-dropzone")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "В каталог" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Загрузить ещё" }));
    expect(screen.getByTestId("upload-dropzone")).toBeInTheDocument();
    expect(screen.queryAllByTestId("upload-group")).toHaveLength(0);
  });

  it("неудачная книга называет причину, «Повторить» отправляет только её", async () => {
    answerUploads({ title: "Первая" }, { title: "Вторая" });
    const bodies = answerCreate((body, call) => (
      body.metadata.title === "Вторая" && call === 2 ? HttpResponse.json({ detail: "Internal" }, { status: 500 }) : created()
    ));
    const { user } = await openWith("a.fb2", "b.fb2");
    await user.click(save());

    const retry = await screen.findByRole("button", { name: "Повторить" });
    const [first, second] = cards();
    expect(within(first).getByText("Сохранена")).toBeInTheDocument();
    expect(within(second).getByText(/Не сохранена\. Ошибка на сервере/)).toBeInTheDocument();
    expect(screen.queryByText("Сохранено!")).not.toBeInTheDocument();
    expect(screen.queryByTestId("upload-dropzone")).not.toBeInTheDocument();

    await user.click(retry);
    await waitFor(() => expect(within(cards()[1]).getByText("Сохранена")).toBeInTheDocument());
    expect(bodies.map((b) => b.metadata.title)).toEqual(["Первая", "Вторая", "Вторая"]);
    expect(screen.getByText("Сохранено!")).toBeInTheDocument();
  });

  it("«Загрузить ещё» убирает и неудачную книгу", async () => {
    answerUploads({});
    answerCreate(() => HttpResponse.error());
    const { user } = await openWith("a.fb2");
    await user.click(save());
    expect(await screen.findByText(/Не сохранена\. Нет связи с сервером/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Повторить" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Загрузить ещё" }));
    expect(screen.queryAllByTestId("upload-group")).toHaveLength(0);
    expect(screen.getByTestId("upload-dropzone")).toBeInTheDocument();
  });

  it("где повтор не поможет, «Повторить» нет", async () => {
    answerUploads({});
    answerCreate(() => HttpResponse.json({ detail: "У книги нет названия" }, { status: 400 }));
    const { user } = await openWith("a.fb2");
    await user.click(save());
    expect(await screen.findByText(/Не сохранена\. У книги нет названия/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Повторить" })).not.toBeInTheDocument();
  });

  it("файл, не загрузившийся до «Сохранить», остаётся с причиной и без «Повторить»", async () => {
    answerUploads({ error: "Повреждённый ZIP" }, {});
    answerCreate(created);
    const { user } = await openWith("broken.zip", "a.fb2");
    await user.click(save());
    expect(await screen.findByText("Сохранена")).toBeInTheDocument();
    expect(screen.getByText("Повреждённый ZIP")).toBeInTheDocument();
    expect(screen.getByText(/broken\.zip/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Повторить" })).not.toBeInTheDocument();
    expect(screen.queryByText("Сохранено!")).not.toBeInTheDocument();
  });

  it("после «Сохранить» книги нельзя убрать или объединить", async () => {
    answerUploads({ title: "Первая" }, { title: "Вторая" });
    answerCreate(created);
    const { user } = await openWith("a.fb2", "b.fb2");
    await user.click(save());
    await waitFor(() => expect(screen.getAllByText("Сохранена")).toHaveLength(2));
    expect(screen.queryByRole("button", { name: /Объединить|✕/ })).not.toBeInTheDocument();
  });
});

describe("Файл не загрузился", () => {
  it.each([
    [413, "Файл слишком большой"],
    [502, "Ошибка на сервере"],
  ])("ответ %s прокси без объяснения назван по-русски", async (status, text) => {
    server.use(http.post("/api/upload", () => new HttpResponse("<html></html>", { status })));
    await openWith("a.fb2");
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("нет связи", async () => {
    server.use(http.post("/api/upload", () => HttpResponse.error()));
    await openWith("a.fb2");
    expect(await screen.findByText("Нет связи с сервером")).toBeInTheDocument();
  });

  const ACCOUNT = { id: 1, username: "admin", displayName: null, email: null, role: "admin" };

  const EXTENSIONS = ["fb2", "epub", "pdf", "zip"];

  it("файл чужого вида виден с причиной, не отправляется и не мешает сохранить остальные", async () => {
    const sent: string[] = [];
    answerUploads({ title: "Книга" });
    answerCreate(created);
    server.events.on("request:start", ({ request }) => {
      if (request.url.endsWith("/api/upload")) sent.push(request.url);
    });
    const user = userEvent.setup({ applyAccept: false });
    const { container } = renderWithProviders(<ProtectedRoute><UploadForm /></ProtectedRoute>);
    await screen.findByText("FB2, EPUB, PDF или ZIP-архив");
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.accept).toBe(".fb2,.epub,.pdf,.zip");
    await user.upload(input, [new File(["x"], "a.fb2"), new File(["x"], "фото.JPG"), new File(["x"], "README")]);

    expect(await screen.findAllByText("Формат файла не поддерживается, нужен FB2, EPUB, PDF или ZIP")).toHaveLength(2);
    await waitFor(() => expect(save()).toBeEnabled());
    expect(sent).toHaveLength(1);
    await user.click(save());
    expect(await screen.findByText("Сохранена")).toBeInTheDocument();
    server.events.removeAllListeners();
  });

  it("список форматов неизвестен — окно выбора любое, строки о форматах нет, решает сервер", async () => {
    server.use(
      http.get("/api/auth/me", () => HttpResponse.json(ACCOUNT)),
      http.post("/api/upload", () => HttpResponse.json({ detail: "Отказ сервера" }, { status: 400 })),
    );
    const { container } = renderWithProviders(<ProtectedRoute><UploadForm /></ProtectedRoute>);
    await screen.findByText("Перетащите файлы сюда");
    expect(screen.queryByText(/FB2/)).not.toBeInTheDocument();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toHaveAttribute("accept");
    await userEvent.upload(input, new File(["x"], "a.mobi"));
    expect(await screen.findByText("Отказ сервера")).toBeInTheDocument();
  });

  async function uploadBigFile(me: object) {
    let sent = false;
    server.use(
      http.get("/api/auth/me", () => HttpResponse.json(me)),
      http.post("/api/upload", () => { sent = true; return HttpResponse.json({ detail: "Отказ сервера" }, { status: 400 }); }),
    );
    const file = new File(["x"], "big.pdf");
    Object.defineProperty(file, "size", { value: 60.4 * 1048576 });
    const { container } = renderWithProviders(<ProtectedRoute><UploadForm /></ProtectedRoute>);
    await screen.findByTestId("upload-dropzone");
    await userEvent.upload(container.querySelector('input[type="file"]') as HTMLInputElement, file);
    return () => sent;
  }

  it("файл больше предела, названного сервером, не отправляется", async () => {
    const sent = await uploadBigFile({ ...ACCOUNT, maxUploadSize: 50 * 1048576, uploadExtensions: EXTENSIONS });
    expect(await screen.findByText("Файл слишком большой: 60.4 МБ, можно не больше 50.0 МБ")).toBeInTheDocument();
    expect(sent()).toBe(false);
  });

  it("предел неизвестен — решает сервер", async () => {
    const sent = await uploadBigFile(ACCOUNT);
    expect(await screen.findByText("Отказ сервера")).toBeInTheDocument();
    expect(sent()).toBe(true);
  });
});

describe("Что отправляется из карточки", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    server.use(http.delete("/api/uploads/:tempId", () => HttpResponse.json({ ok: true })));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const shownCover = (container: Element) => container.querySelector("img")?.getAttribute("src") ?? null;

  it("все файлы книги и та обложка, которая показана", async () => {
    answerUploads({ format: "FB2" }, { format: "EPUB", coverUrl: "/api/uploads/cover/t2" });
    const bodies = answerCreate(created);
    const { user, container } = await openWith("a.fb2", "a.epub");
    expect(shownCover(container)).toBe("/api/uploads/cover/t2");
    await user.click(save());
    await screen.findByText("Сохранена");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ tempIds: ["t1", "t2"], coverTempId: "t2" });
  });

  it("обложка присоединённой книги", async () => {
    answerUploads({ title: "Первая" }, { title: "Вторая", format: "EPUB", coverUrl: "/api/uploads/cover/t2" });
    const bodies = answerCreate(created);
    const { user, container } = await openWith("a.fb2", "b.epub");
    await user.click(within(cards()[1]).getByRole("button", { name: /Объединить/ }));
    await user.click(cards()[0]);
    expect(shownCover(container)).toBe("/api/uploads/cover/t2");
    await user.click(save());
    await screen.findByText("Сохранена");
    expect(bodies[0]).toMatchObject({ tempIds: ["t1", "t2"], coverTempId: "t2" });
  });

  it("убран файл, давший обложку, — уходит и она", async () => {
    answerUploads({ format: "FB2" }, { format: "EPUB", coverUrl: "/api/uploads/cover/t2" });
    const bodies = answerCreate(created);
    const { user, container } = await openWith("a.fb2", "a.epub");
    await user.click(within(screen.getByText("EPUB").parentElement as HTMLElement).getByRole("button", { name: "✕" }));
    expect(shownCover(container)).toBeNull();
    await user.click(save());
    await screen.findByText("Сохранена");
    expect(bodies[0]).toMatchObject({ tempIds: ["t1"], coverTempId: null });
  });

  it("второй файл того же формата не отправляется, и об этом сказано", async () => {
    answerUploads({}, {});
    const bodies = answerCreate(created);
    const { user } = await openWith("a.fb2", "b.fb2");
    await user.click(save());
    expect(await screen.findByText(/FB2 пропущен/)).toBeInTheDocument();
    expect(bodies[0].tempIds).toEqual(["t1"]);
  });

  it("предупреждение о дубликате уходит вместе с лишним файлом", async () => {
    answerUploads({}, {});
    const { user } = await openWith("a.fb2", "b.fb2");
    expect(screen.getByText(/дубликат будет пропущен/)).toBeInTheDocument();
    await user.click(within(screen.getAllByText("FB2")[1].parentElement as HTMLElement).getByRole("button", { name: "✕" }));
    expect(screen.queryByText(/дубликат будет пропущен/)).not.toBeInTheDocument();
  });

  const similar = (coverUrl: string | null) => ({ id: 42, title: "Есть", authors: [], coverUrl });

  it("«Добавить как формат» показывает обложку книги из библиотеки и называет пропущенный формат", async () => {
    answerUploads(
      { format: "FB2", coverUrl: "/api/uploads/cover/t1", duplicate: similar("/api/covers/42?t=1") },
      { format: "EPUB", duplicate: similar("/api/covers/42?t=1") },
    );
    let body: SavedFiles | null = null;
    server.use(http.post("/api/books/42/add-format", async ({ request }) => {
      body = await request.json() as SavedFiles;
      return HttpResponse.json({ ok: true, added: ["EPUB"], skipped: ["FB2"] });
    }));
    const { user, container } = await openWith("a.fb2", "a.epub");
    expect(shownCover(container)).toBe("/api/uploads/cover/t1");
    await user.click(screen.getByRole("button", { name: "Добавить как формат" }));
    expect(shownCover(container)).toBe("/api/covers/42?t=1");
    await user.click(screen.getByRole("button", { name: "Сохранить как отдельную" }));
    expect(shownCover(container)).toBe("/api/uploads/cover/t1");

    await user.click(screen.getByRole("button", { name: "Добавить как формат" }));
    await user.click(save());
    expect(await screen.findByText(/FB2 пропущен/)).toBeInTheDocument();
    expect(body).toEqual({ tempIds: ["t1", "t2"], coverTempId: "t1" });
  });

  it("у книги из библиотеки обложки нет — показана обложка файла", async () => {
    answerUploads({ coverUrl: "/api/uploads/cover/t1", duplicate: similar(null) });
    const { user, container } = await openWith("a.fb2");
    await user.click(screen.getByRole("button", { name: "Добавить как формат" }));
    expect(shownCover(container)).toBe("/api/uploads/cover/t1");
  });
});
