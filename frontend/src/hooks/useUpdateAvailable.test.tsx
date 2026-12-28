// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { server } from "@/test/msw/server";
import { useUpdateAvailable } from "./useUpdateAvailable";

function Wrapper({ children }: Readonly<{ children: ReactNode }>) {
  return <MemoryRouter>{children}</MemoryRouter>;
}

describe("useUpdateAvailable", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
  });

  it("stays false when the page has no build version (development)", async () => {
    server.use(
      http.get("/version.txt", () => new HttpResponse("8", { status: 200 })),
    );
    const { result } = renderHook(() => useUpdateAvailable(), { wrapper: Wrapper });
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current[0]).toBe(false);
  });

  it("stays false when server version matches build version", async () => {
    document.head.innerHTML = '<meta name="build-version" content="7">';
    server.use(
      http.get("/version.txt", () => new HttpResponse("7", { status: 200 })),
    );
    const { result } = renderHook(() => useUpdateAvailable(), { wrapper: Wrapper });
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current[0]).toBe(false);
  });

  it("flips to true when server version differs from build version", async () => {
    document.head.innerHTML = '<meta name="build-version" content="7">';
    server.use(
      http.get("/version.txt", () => new HttpResponse("8", { status: 200 })),
    );
    const { result } = renderHook(() => useUpdateAvailable(), { wrapper: Wrapper });
    await waitFor(() => {
      expect(result.current[0]).toBe(true);
    });
  });

  it("reload invokes globalThis.location.reload", () => {
    const reloadSpy = vi.fn();
    const originalLocation = globalThis.location;
    Object.defineProperty(globalThis, "location", {
      value: { ...originalLocation, reload: reloadSpy },
      configurable: true,
    });
    try {
      const { result } = renderHook(() => useUpdateAvailable(), { wrapper: Wrapper });
      result.current[1]();
      expect(reloadSpy).toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, "location", { value: originalLocation, configurable: true });
    }
  });
});
