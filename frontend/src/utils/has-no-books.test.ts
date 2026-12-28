import { describe, expect, it } from "vitest";
import { hasNoBooks } from "./has-no-books";

describe("hasNoBooks", () => {
  it.each([[0, true], [1, false], [12, false]])("книг %d → %s", (bookCount, expected) => {
    expect(hasNoBooks(bookCount)).toBe(expected);
  });
});
