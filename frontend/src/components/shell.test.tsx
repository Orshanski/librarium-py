// @vitest-environment jsdom
import { it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import { LOOKS, lookOf } from "@/test/looks";
import { renderWithProviders } from "@/test/render";
import Shell from "./shell";

vi.mock("../hooks/useUpdateAvailable", () => ({ useUpdateAvailable: () => [true, vi.fn()] }));

// Зелёный и до правки; ловит кнопку, взявшую соседний вид.
it("«Обновить» с тусклой золотой рамкой", async () => {
  renderWithProviders(<Shell>текст</Shell>);
  expect(lookOf(await screen.findByRole("button", { name: "Обновить" }))).toEqual(LOOKS.dimGoldButton);
});
