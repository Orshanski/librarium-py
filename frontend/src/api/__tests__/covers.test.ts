// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "@/test/msw/server";
import { fullCoverUrl, getCover } from "../endpoints/covers";

const params = (url: string) => Object.fromEntries(new URL(url, "http://x").searchParams);

describe("полная обложка", () => {
  it("адрес сохраняет метку времени, и повторное обращение его не меняет", () => {
    const url = fullCoverUrl("/api/covers/42?t=2026-12-28 10:00:00");
    expect(params(url!)).toEqual({ t: "2026-12-28 10:00:00", full: "1" });
    expect(fullCoverUrl(url)).toBe(url);
    expect(fullCoverUrl("/api/covers/42")).toBe("/api/covers/42?full=1");
  });

  it("у книги нет обложки — адреса нет, сервер не спрашивается", async () => {
    expect(fullCoverUrl(null)).toBeNull();
    expect(await getCover(null)).toBeNull();
  });

  it("картинка для чтения без сети берётся по адресу с меткой: иначе до часа отдаётся старая", async () => {
    let asked = "";
    server.use(http.get("/api/covers/42", ({ request }) => {
      asked = request.url;
      return HttpResponse.text("cover");
    }));
    await getCover("/api/covers/42?t=7");
    expect(params(asked)).toEqual({ t: "7", full: "1" });
  });
});
