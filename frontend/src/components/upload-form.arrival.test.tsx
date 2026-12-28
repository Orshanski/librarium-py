// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { server } from "@/test/msw/server";
import { renderWithProviders } from "@/test/render";
import UploadForm from "./upload-form";
import type { SavedFiles, UploadMetadata, UploadResponse } from "@/api/endpoints/upload";

const EMPTY: UploadMetadata = {
  title: "", authors: "", series: "", seriesNumber: "", description: "",
  language: "", tags: "", publisher: "", pubDate: "", isbn: "",
};

type Answer = Partial<Omit<UploadResponse, "metadata">> & { title: string };

/** Файл загрузился, пока на странице что-то изменили: ответ на каждую загрузку отпускает сам тест. */
async function openWithUploading(...names: string[]) {
  const user = userEvent.setup();
  const held: ((answer: Response) => void)[] = [];
  const deleted: string[] = [];
  const saved: (SavedFiles & { metadata: UploadMetadata })[] = [];
  server.use(
    http.post("/api/upload", () => new Promise<Response>((resolve) => { held.push(resolve); })),
    http.delete("/api/uploads/:tempId", ({ params }) => {
      deleted.push(params.tempId as string);
      return HttpResponse.json({ ok: true });
    }),
    http.post("/api/books/create", async ({ request }) => {
      saved.push(await request.json() as SavedFiles & { metadata: UploadMetadata });
      return HttpResponse.json({ bookId: 100 });
    }),
  );
  const { container } = renderWithProviders(<UploadForm />);
  const add = async (name: string) => {
    const count = held.length;
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, new File(["x"], name));
    await waitFor(() => expect(held).toHaveLength(count + 1));
  };
  for (const name of names) await add(name);

  /** Ответ пришёл, и страница его обработала. */
  const settle = async (n: number, answer: Response) => {
    await act(async () => {
      held[n](answer);
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  };
  const arrive = (n: number, { title, ...rest }: Answer) => settle(n, HttpResponse.json({
    tempId: `t${n + 1}`, format: "FB2", coverUrl: null, duplicate: null, metadata: { ...EMPTY, title }, ...rest,
  } satisfies UploadResponse));
  const fail = (n: number) => settle(n, HttpResponse.json({ detail: "Повреждённый ZIP" }, { status: 400 }));
  const merge = async (source: number, target: number) => {
    await user.click(within(cards()[source]).getByRole("button", { name: /Объединить/ }));
    await user.click(cards()[target]);
  };
  const save = async () => {
    await user.click(screen.getByRole("button", { name: /Сохранить всё/ }));
    await waitFor(() => expect(screen.queryAllByText("Сохраняется…")).toHaveLength(0));
  };
  return { user, add, arrive, fail, merge, save, deleted, saved };
}

const cards = () => screen.queryAllByTestId("upload-group");

describe("Файл загрузился после того, как карточку изменили", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["крестик", "✕"],
    ["«Отменить всё»", "Отменить всё"],
  ])("книгу убрали (%s): карточка не возвращается, временный файл удалён", async (_case, button) => {
    const { user, arrive, deleted } = await openWithUploading("a.fb2");
    await user.click(screen.getByRole("button", { name: button }));
    await arrive(0, { title: "Книга" });
    expect(cards()).toHaveLength(0);
    expect(deleted).toEqual(["t1"]);
  });

  it("загрузка убранной книги не удалась — карточка не возвращается", async () => {
    const { user, fail, deleted } = await openWithUploading("a.fb2");
    await user.click(screen.getByRole("button", { name: "✕" }));
    await fail(0);
    expect(cards()).toHaveLength(0);
    expect(screen.queryByText("Повреждённый ZIP")).not.toBeInTheDocument();
    expect(deleted).toEqual([]);
  });

  it("загружающуюся книгу влили в готовую: файл попадает туда, книга сохраняется целиком", async () => {
    const { arrive, merge, save, saved } = await openWithUploading("a.fb2", "very-long-file-name-of-the-second.epub");
    await arrive(0, { title: "Дюна" });
    await merge(0, 1);
    expect(screen.getByText("Дюна")).toBeInTheDocument();
    await arrive(1, { title: "Dune", format: "EPUB" });
    expect(cards()).toHaveLength(1);
    await save();
    expect(saved).toHaveLength(1);
    expect([...saved[0].tempIds].sort()).toEqual(["t1", "t2"]);
    expect(saved[0].metadata.title).toBe("Дюна");
  });

  it("готовую книгу влили в загружающуюся: оба файла остаются на странице", async () => {
    const { arrive, merge, save, saved } = await openWithUploading("very-long-file-name-of-the-first.fb2", "b.epub");
    await arrive(1, { title: "Дюна", format: "EPUB" });
    await merge(1, 0);
    expect(cards()).toHaveLength(1);
    await arrive(0, { title: "Дюна" });
    expect(cards()).toHaveLength(1);
    await save();
    expect(saved.map((body) => [body.tempIds, body.metadata.title])).toEqual([[["t1", "t2"], "Дюна"]]);
  });

  it("объединили две загружающиеся: сведения берутся из файла, похожая книга не теряется", async () => {
    const { arrive, merge } = await openWithUploading("long-name-of-a-file.fb2", "b.epub");
    await merge(0, 1);
    await arrive(1, { title: "Дюна", format: "EPUB", duplicate: { id: 42, title: "Дюна", authors: [], coverUrl: null } });
    expect(cards()).toHaveLength(1);
    expect(screen.getByText(/Похожая книга/)).toBeInTheDocument();
    expect(screen.getByText("FB2")).toBeInTheDocument();
    await arrive(0, { title: "Dune" });
    expect(cards()).toHaveLength(1);
    expect(screen.getByText(/Похожая книга/)).toBeInTheDocument();
    expect(screen.queryByText(/%|обработка/)).not.toBeInTheDocument();
  });

  it("из объединённой карточки убрали загружающийся файл: остальное на месте", async () => {
    const { user, arrive, merge, save, saved, deleted } = await openWithUploading("a.fb2", "b.epub");
    await arrive(0, { title: "Дюна" });
    await merge(0, 1);
    const badge = screen.getByText("EPUB").parentElement as HTMLElement;
    await user.click(within(badge).getByRole("button", { name: "✕" }));
    await arrive(1, { title: "Дюна", format: "EPUB" });
    expect(deleted).toEqual(["t2"]);
    await save();
    expect(saved.map((body) => body.tempIds)).toEqual([["t1"]]);
  });

  it("файл той же книги присоединяется сам и после объединения", async () => {
    const { add, arrive, merge } = await openWithUploading("a.fb2", "b.pdf");
    await merge(1, 0);
    await arrive(0, { title: "Дюна" });
    await arrive(1, { title: "Скан с длинным названием", format: "PDF" });
    await add("c.epub");
    await arrive(2, { title: "Дюна", format: "EPUB" });
    expect(cards()).toHaveLength(1);
  });

  describe("похожая книга и сведения принадлежат файлу", () => {
    const similar = (id: number) => ({ id, title: `Книга ${id} из библиотеки`, authors: [], coverUrl: null });
    const PLAIN: Answer = { title: "Часть Азии. Ордынский период. Полное название" };
    const KNOWN: Answer = { title: "Часть Азии", format: "EPUB", duplicate: similar(27) };
    const shown = () => screen.queryByText(/Похожая книга/)?.textContent ?? null;
    const saveButton = () => screen.getByRole("button", { name: /Сохранить всё/ });
    const removeFile = (user: ReturnType<typeof userEvent.setup>, format: string) =>
      user.click(within(screen.getByText(format).parentElement as HTMLElement).getByRole("button", { name: "✕" }));

    it.each([
      ["в карточку без похожей", 1, 0],
      ["в карточку с похожей", 0, 1],
    ])("готовые карточки объединили %s: предупреждение остаётся", async (_case, source, target) => {
      const { arrive, merge } = await openWithUploading("a.fb2", "b.epub");
      await arrive(0, PLAIN);
      await arrive(1, KNOWN);
      await merge(source, target);
      expect(shown()).toContain("Книга 27");
      expect(saveButton()).toBeDisabled();
    });

    it.each([[[0, 1]], [[1, 0]]])("объединили до конца загрузки, файлы пришли в порядке %j", async (order) => {
      const { arrive, merge } = await openWithUploading("a.fb2", "b.epub");
      await merge(1, 0);
      for (const n of order) await arrive(n, [PLAIN, KNOWN][n]);
      expect(shown()).toContain("Книга 27");
      expect(saveButton()).toBeDisabled();
      expect(screen.getByText(PLAIN.title)).toBeInTheDocument();
    });

    it("с файлом уходят его название и похожая книга", async () => {
      const { user, arrive, merge, save, saved } = await openWithUploading("a.fb2", "b.epub");
      await arrive(0, { title: "Дюна" });
      await arrive(1, { ...KNOWN, title: "Часть Азии. Ордынский период" });
      await merge(0, 1);
      await user.click(screen.getByRole("button", { name: "Добавить как формат" }));
      await removeFile(user, "EPUB");
      expect(shown()).toBeNull();
      expect(screen.getByText("Дюна")).toBeInTheDocument();
      await save();
      expect(saved.map((body) => [body.tempIds, body.metadata.title])).toEqual([[["t1"], "Дюна"]]);
    });

    it("выбор остаётся, пока предлагается та же книга", async () => {
      const { user, arrive, merge } = await openWithUploading("a.fb2", "b.epub");
      await arrive(0, PLAIN);
      await arrive(1, KNOWN);
      await user.click(screen.getByRole("button", { name: "Сохранить как отдельную" }));
      await merge(1, 0);
      expect(shown()).toContain("Книга 27");
      expect(saveButton()).toBeEnabled();
    });

    it("предложена другая книга — выбор спрашивается снова", async () => {
      const { user, arrive, merge } = await openWithUploading("a.fb2", "b.epub");
      await arrive(0, { title: "Первая", duplicate: similar(1) });
      await arrive(1, { title: "Вторая", format: "EPUB", duplicate: similar(2) });
      await user.click(within(cards()[0]).getByRole("button", { name: "Добавить как формат" }));
      await merge(1, 0);
      expect(shown()).toContain("Книга 1 ");
      expect(saveButton()).toBeEnabled();
      await removeFile(user, "FB2");
      expect(shown()).toContain("Книга 2 ");
      expect(saveButton()).toBeDisabled();
    });
  });

  it("«Отменить всё» посреди объединения: новая книга не предлагается как цель", async () => {
    const { user, add } = await openWithUploading("a.fb2", "b.fb2");
    await user.click(within(cards()[0]).getByRole("button", { name: /Объединить/ }));
    await user.click(screen.getByRole("button", { name: "Отменить всё" }));
    await add("c.fb2");
    expect(screen.queryByText("Нажмите для объединения")).not.toBeInTheDocument();
  });
});
