// @vitest-environment jsdom
import { expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useOpenFailure } from "./useOpenFailure";

it("сбой относится к тому файлу, который не открылся", () => {
  const broken = new Blob(["broken"]);
  const { result, rerender } = renderHook(({ blob }) => useOpenFailure(blob), { initialProps: { blob: broken } });
  expect(result.current.openError).toBeNull();

  act(() => result.current.handleOpenFailed(new Error("File type not supported")));
  expect(result.current.openError).toBe("Не удалось открыть книгу. Неизвестная ошибка");

  rerender({ blob: new Blob(["whole"]) });
  expect(result.current.openError).toBeNull();
});
