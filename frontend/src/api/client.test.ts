// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { server } from "../test/msw/server";
import { client } from "./client";
import {
  ApiError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  OfflineError,
  ServerError,
  UnauthenticatedError,
  UnknownError,
  ValidationError,
} from "./errors";

// Server is already listening via global setupFiles.
afterEach(() => server.resetHandlers());

describe("client — happy path", () => {
  it("parses JSON response", async () => {
    server.use(http.get("/api/thing", () => HttpResponse.json({ ok: 1 })));
    const data = await client<{ ok: number }>("GET", "/api/thing");
    expect(data).toEqual({ ok: 1 });
  });

  it("serializes JSON body and sets Content-Type", async () => {
    let captured: { headers: Record<string, string>; body: string } | null = null;
    server.use(
      http.post("/api/thing", async ({ request }) => {
        const body = await request.text();
        captured = {
          headers: Object.fromEntries(request.headers.entries()),
          body,
        };
        return HttpResponse.json({ ok: true });
      }),
    );
    await client("POST", "/api/thing", { body: { a: 1 } });
    expect(captured!.headers["content-type"]).toContain("application/json");
    expect(captured!.headers["x-requested-with"]).toBe("XMLHttpRequest");
    expect(captured!.body).toBe('{"a":1}');
  });

  it("does NOT set Content-Type for FormData body", async () => {
    let capturedContentType: string | undefined;
    server.use(
      http.post("/api/upload", ({ request }) => {
        capturedContentType = request.headers.get("content-type") ?? undefined;
        return HttpResponse.json({ ok: true });
      }),
    );
    const form = new FormData();
    form.append("file", new Blob(["x"]), "x.txt");
    await client("POST", "/api/upload", { body: form });
    // multipart/form-data with boundary set by runtime, never application/json.
    expect(capturedContentType ?? "").toContain("multipart/form-data");
  });

  it("builds query string from query options", async () => {
    let requestedUrl = "";
    server.use(
      http.get("/api/list", ({ request }) => {
        requestedUrl = request.url;
        return HttpResponse.json({ items: [] });
      }),
    );
    await client("GET", "/api/list", { query: { q: "hello", limit: 10, skip: undefined } });
    expect(requestedUrl).toContain("q=hello");
    expect(requestedUrl).toContain("limit=10");
    expect(requestedUrl).not.toContain("skip=");
  });

  it("does NOT set X-Requested-With on GET (CSRF header is mutating-only)", async () => {
    let captured: Record<string, string> = {};
    server.use(
      http.get("/api/thing", ({ request }) => {
        captured = Object.fromEntries(request.headers.entries());
        return HttpResponse.json({ ok: true });
      }),
    );
    await client("GET", "/api/thing");
    expect(captured["x-requested-with"]).toBeUndefined();
  });
});

describe("client — error mapping", () => {
  it.each([
    [401, UnauthenticatedError],
    [403, ForbiddenError],
    [404, NotFoundError],
    [409, ConflictError],
    [500, ServerError],
    [503, ServerError],
    [418, UnknownError],
  ])("status %s maps to %s", async (status, Cls) => {
    server.use(
      http.get("/api/err", () =>
        HttpResponse.json({ detail: "Something" }, { status }),
      ),
    );
    await expect(client("GET", "/api/err")).rejects.toBeInstanceOf(Cls);
  });

  it("status 422 maps to ValidationError with typed fields", async () => {
    const fields = [{ type: "missing", loc: ["body", "title"], msg: "Field required" }];
    server.use(
      http.post("/api/v", () => HttpResponse.json({ detail: fields }, { status: 422 })),
    );
    try {
      await client("POST", "/api/v", { body: {} });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ValidationError);
      expect((err as ValidationError).fields).toEqual(fields);
    }
  });

  it("error without usable detail has none, the status stays in the message", async () => {
    server.use(http.get("/api/err", () => HttpResponse.json({}, { status: 500 })));
    try {
      await client("GET", "/api/err");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).detail).toBeNull();
      expect((err as ApiError).message).toBe("HTTP 500");
    }
  });

  it("malformed JSON error body is an error without detail", async () => {
    server.use(
      http.get("/api/err", () =>
        new HttpResponse("<<not json>>", {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    try {
      await client("GET", "/api/err");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ServerError);
      expect((err as ApiError).detail).toBeNull();
    }
  });
});

describe("client — AbortError passthrough", () => {
  it("rethrows AbortError as-is, not mapped to ApiError", async () => {
    const ctl = new AbortController();
    // Abort the signal before the request even starts.
    ctl.abort();
    try {
      await client("GET", "/api/slow", { signal: ctl.signal });
      expect.unreachable();
    } catch (err) {
      // AbortError is a DOMException with name "AbortError".
      // Not mapped to ApiError — rethrown as-is.
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).name).toBe("AbortError");
      expect(err).not.toBeInstanceOf(ApiError);
    }
  });
});

describe("client — OfflineError on network failure", () => {
  it("maps non-Abort fetch throw to OfflineError", async () => {
    // Replace globalThis.fetch with a function that throws a non-Abort TypeError
    // (exactly what the browser does on DNS fail / CORS / offline).
    const orig = globalThis.fetch;
    globalThis.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
    try {
      await expect(client("GET", "/api/unreachable")).rejects.toBeInstanceOf(
        OfflineError,
      );
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("client — 204 No Content", () => {
  it("returns undefined for 204 responses (no body to parse)", async () => {
    server.use(http.delete("/api/thing/1", () => new HttpResponse(null, { status: 204 })));
    const result = await client("DELETE", "/api/thing/1");
    expect(result).toBeUndefined();
  });
});

describe("client — blob download", () => {
  it("returns Blob when blob:true without progress callback", async () => {
    server.use(
      http.get("/api/file", () =>
        HttpResponse.arrayBuffer(new Uint8Array([1, 2, 3]).buffer, {
          headers: { "Content-Type": "application/octet-stream" },
        }),
      ),
    );
    const result = await client<Blob>("GET", "/api/file", { blob: true });
    expect(result).toBeInstanceOf(Blob);
    expect(result.size).toBe(3);
  });

  it("invokes onProgress with percent when Content-Length is known", async () => {
    const events: Array<[number, number]> = [];
    server.use(
      http.get("/api/file", () => {
        return new HttpResponse(new Uint8Array([1, 2, 3, 4]).buffer, {
          status: 200,
          headers: { "Content-Length": "4", "Content-Type": "application/octet-stream" },
        });
      }),
    );
    await client<Blob>("GET", "/api/file", {
      blob: true,
      onProgress: (percent, bytes) => events.push([percent, bytes]),
    });
    expect(events.length).toBeGreaterThan(0);
    const last = events[events.length - 1];
    expect(last[0]).toBe(100);
    expect(last[1]).toBe(4);
  });

  it("emits percent=-1 when Content-Length is missing", async () => {
    const events: Array<[number, number]> = [];
    server.use(
      http.get("/api/file", () => {
        return new HttpResponse(new Uint8Array([7, 8, 9]).buffer, {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" },
          // no Content-Length
        });
      }),
    );
    await client<Blob>("GET", "/api/file", {
      blob: true,
      onProgress: (percent, bytes) => events.push([percent, bytes]),
    });
    expect(events.length).toBeGreaterThan(0);
    expect(events.every(([p]) => p === -1)).toBe(true);
  });

  it("falls back to res.blob() when body stream is unavailable (no onProgress events)", async () => {
    // Some runtimes / fakes return a Response without a readable body — verify
    // the fallback path returns a Blob and never invokes onProgress.
    // Build a minimal Response-shaped object instead of a real Response, since
    // a Response with body=null can't be constructed with `new Response()` and
    // proxying around private slots fails at runtime.
    const orig = globalThis.fetch;
    const events: Array<[number, number]> = [];
    const fakeBlob = new Blob([new Uint8Array([10, 20, 30])]);
    const fakeRes = {
      ok: true,
      status: 200,
      body: null,
      headers: new Headers(),
      blob: () => Promise.resolve(fakeBlob),
    } as unknown as Response;
    globalThis.fetch = () => Promise.resolve(fakeRes);
    try {
      const result = await client<Blob>("GET", "/api/file", {
        blob: true,
        onProgress: (percent, bytes) => events.push([percent, bytes]),
      });
      expect(result).toBe(fakeBlob);
      expect(events.length).toBe(0);
    } finally {
      globalThis.fetch = orig;
    }
  });
});
