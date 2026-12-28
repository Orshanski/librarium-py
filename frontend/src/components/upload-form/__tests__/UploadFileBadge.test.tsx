// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import UploadFileBadge from "../UploadFileBadge";
import type { UploadEntry } from "../../upload-form.types";

const FILE = { id: "f1", name: "book.fb2", size: "100 КБ", format: "FB2" };

function uploading(progress = 0): UploadEntry {
  return { ...FILE, status: "uploading", progress };
}

describe("UploadFileBadge", () => {
  it("shows format and size", () => {
    render(<UploadFileBadge file={uploading()} showRemove={false} onRemove={() => {}} />);
    expect(screen.getByText("FB2")).toBeInTheDocument();
    expect(screen.getByText("100 КБ")).toBeInTheDocument();
  });

  it("uploading + progress < 99 → shows percent", () => {
    render(<UploadFileBadge file={uploading(42)} showRemove={false} onRemove={() => {}} />);
    expect(screen.getByText("42%")).toBeInTheDocument();
    expect(screen.queryByText(/обработка/)).not.toBeInTheDocument();
  });

  it("uploading + progress >= 99 → shows spinner with «обработка…»", () => {
    render(<UploadFileBadge file={uploading(100)} showRemove={false} onRemove={() => {}} />);
    expect(screen.getByText(/обработка/)).toBeInTheDocument();
    expect(screen.queryByText("100%")).not.toBeInTheDocument();
  });

  it("error → shows error message", () => {
    render(<UploadFileBadge file={{ ...FILE, status: "error", error: "File too large" }} showRemove={false} onRemove={() => {}} />);
    expect(screen.getByText("File too large")).toBeInTheDocument();
  });

  it("showRemove=false → no ✕ button", () => {
    render(<UploadFileBadge file={uploading()} showRemove={false} onRemove={() => {}} />);
    expect(screen.queryByRole("button", { name: "✕" })).not.toBeInTheDocument();
  });

  it("showRemove=true + click → onRemove called", async () => {
    const onRemove = vi.fn();
    render(<UploadFileBadge file={uploading()} showRemove={true} onRemove={onRemove} />);
    await userEvent.click(screen.getByRole("button", { name: "✕" }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
