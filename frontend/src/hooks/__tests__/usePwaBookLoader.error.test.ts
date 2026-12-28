// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { renderHook, waitFor } from "@testing-library/react";
import "fake-indexeddb/auto";
import { server } from "@/test/msw/server";
import { initDB, _resetDB, saveOfflineBook } from "../../utils/offline-storage";
import { usePwaBookLoader } from "../usePwaBookLoader";

function brokenDownload() {
  let sent = false;
  return new HttpResponse(new ReadableStream({
    pull(controller) {
      if (sent) controller.error(new TypeError("network error"));
      else controller.enqueue(new Uint8Array(10));
      sent = true;
    },
  }));
}

async function openingError(bookId = "7"): Promise<string | null> {
  const { result } = renderHook(() => usePwaBookLoader({
    bookId, format: "fb2", deviceName: "mac",
    onLocalDataLoaded: () => {}, onSyncNeeded: async () => {},
  }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  return result.current.error;
}

describe("Книга не открылась: что видит читатель", () => {
  beforeEach(async () => {
    vi.stubGlobal("navigator", Object.create(navigator, { onLine: { value: true, configurable: true } }));
    await initDB();
    await _resetDB();
    await initDB();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["нет связи", () => HttpResponse.error(), "Нет связи с сервером"],
    ["связь оборвалась посреди скачивания", brokenDownload, "Нет связи с сервером"],
    ["сбой сервера", () => new HttpResponse(null, { status: 500 }), "Ошибка на сервере"],
    // Ловит потерю объяснения сервера: вместо него была бы «Неизвестная ошибка».
    ["книги нет", () => HttpResponse.json({ detail: "Книга не найдена" }, { status: 404 }), "Книга не найдена"],
  ])("%s", async (_case, answer, text) => {
    server.use(http.get("/api/books/7/download", answer));
    expect(await openingError()).toBe(text);
  });

  it("негодный номер в адресе", async () => {
    expect(await openingError("abc")).toBe("Книга не найдена");
  });

  it("файл скачан, сведения о книге — нет", async () => {
    server.use(
      http.get("/api/books/7/download", () => new HttpResponse("x")),
      http.get("/api/books/7", () => new HttpResponse(null, { status: 500 })),
    );
    expect(await openingError()).toBe("Ошибка на сервере");
  });

  describe("без сети", () => {
    beforeEach(() => {
      vi.stubGlobal("navigator", Object.create(navigator, { onLine: { value: false, configurable: true } }));
    });

    it("книга не сохранена", async () => {
      expect(await openingError()).toBe("Книга не сохранена для оффлайн-чтения");
    });

    it("сохранён другой формат", async () => {
      const book = { id: 7, title: "Книга", authors: [] } as unknown as Parameters<typeof saveOfflineBook>[0];
      await saveOfflineBook(book, [{ format: "EPUB", fileBlob: new Blob(["x"]), fileSize: 1 }], new Blob(["c"]));
      expect(await openingError()).toBe("Формат не найден в оффлайн-хранилище");
    });
  });
});
