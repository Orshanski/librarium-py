import { expect, it } from "vitest";
import { fileExtension } from "./upload-formats";

// Та же таблица — в backend/tests/test_book_formats.py: страница отклоняет ровно то, что отклонил бы сервер.
it.each([
  ["a.fb2", "fb2"],
  ["Том 1. Начало.EPUB", "epub"],
  [".a.fb2", "fb2"],
  ["README", ""],
  ["a.", ""],
  [".fb2", ""],
  ["..fb2", ""],
])("расширение %s — «%s»", (name, extension) => {
  expect(fileExtension(name)).toBe(extension);
});
