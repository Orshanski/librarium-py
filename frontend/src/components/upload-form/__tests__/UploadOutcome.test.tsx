// @vitest-environment jsdom
import { it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LOOKS, lookOf } from "@/test/looks";
import type { BookGroup } from "../../upload-form.types";
import UploadOutcome from "../UploadOutcome";

const group: BookGroup = {
  key: "g1",
  files: [],
  duplicateActions: {},
  outcome: { status: "failed", reason: { text: "Нет связи с сервером", canRetry: true } },
};

// Зелёный и до правки; ловит кнопку, взявшую соседний вид.
it.each([
  [false, "1"],
  [true, "0.5"],
])("«Повторить» с яркой золотой рамкой, недоступна: %s", (retryDisabled, opacity) => {
  render(<UploadOutcome group={group} retryDisabled={retryDisabled} onRetry={vi.fn()} />);
  const retry = screen.getByRole("button", { name: "Повторить" });
  expect(lookOf(retry)).toEqual(LOOKS.brightGoldButton);
  expect(retry).toHaveStyle({ opacity });
});
