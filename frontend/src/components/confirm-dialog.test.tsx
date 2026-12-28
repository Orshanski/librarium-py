// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import ConfirmDialog from "./confirm-dialog";

const dialog = () => screen.getByTestId("confirm-dialog-submit").parentElement!.parentElement!;

describe("окно подтверждения", () => {
  it("со списком: выше по экрану, список прокручивается сам, кнопки вне него", () => {
    render(
      <ConfirmDialog message="Удалить?" onConfirm={vi.fn()} onCancel={vi.fn()}
        items={[{ id: 1, name: "Кенин" }, { id: 2, name: "Торин" }]} />,
    );

    expect(dialog().style.top).toBe("20vh");
    expect(screen.getByText("Удалить?").style.marginBottom).toBe("16px");
    const list = screen.getByText("Кенин").parentElement!;
    expect(list).toContainElement(screen.getByText("Торин"));
    expect(list.style).toMatchObject({
      fontSize: "13px", lineHeight: "1.9", color: "rgb(204, 204, 204)",
      maxHeight: "40vh", overflowY: "auto", marginBottom: "24px",
    });
    expect(list).not.toContainElement(screen.getByTestId("confirm-dialog-submit"));
  });

  it("стоит вне того, кто его открыл: чужой слой не прячет под себя затемнение", () => {
    const { container } = render(<ConfirmDialog message="Удалить?" onConfirm={vi.fn()} onCancel={vi.fn()} />);

    expect(container).toBeEmptyDOMElement();
    expect(document.body).toContainElement(screen.getByTestId("confirm-dialog-submit"));
  });

  // Ловит: 20vh всем окнам, а не только окну со списком.
  it("без списка — как было", () => {
    render(<ConfirmDialog message="Удалить?" onConfirm={vi.fn()} onCancel={vi.fn()} />);

    expect(dialog().style.top).toBe("30vh");
    expect(screen.getByText("Удалить?").style.marginBottom).toBe("24px");
  });
});
