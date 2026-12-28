import { describe, it, expect } from "vitest";
import { responseError } from "./errors";
import { errorReason } from "./error-reason";

describe("Причина отказа для человека", () => {
  it.each([400, 403, 404, 409, 418])("ответ %i без объяснения (страница прокси)", (status) => {
    expect(errorReason(responseError(status, null))).toEqual({ text: "Сервер отклонил запрос", canRetry: true });
  });

  it.each([
    [409, "Формат FB2 уже есть", false],
    [502, "Литрес не отвечает", true],
  ])("объяснение сервера показано как есть: %i", (status, detail, canRetry) => {
    expect(errorReason(responseError(status, { detail }))).toEqual({ text: detail, canRetry });
  });
});
