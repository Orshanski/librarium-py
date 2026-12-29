// @vitest-environment jsdom
import { act, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import * as authApi from "@/api/endpoints/auth";
import { ServerError, UnauthenticatedError } from "@/api/errors";
import { metadataCache } from "@/cache";
import { domainEvents } from "@/domain/events";
import { ResponsiveProvider } from "@/responsive";
import { readScrollEntries, writeScrollEntries } from "@/scroll/list-scroll-validity";
import { server } from "@/test/msw/server";
import { AuthProvider } from "@/auth";
import * as offlineRefresh from "@/utils/offline-metadata-refresh";
import { registerMetadataCacheHandlers } from "@/cache/handlers";
import { STORAGE_PREFIX } from "@/cache/storage/persistence";
import { buildSseCursorStorageKey } from "../cursor";
import { registerCursorCriticalServerEventHandler } from "../server-events";
import { useServerEvents } from "../useServerEvents";

class FakeEventSource {
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, (event: MessageEvent<string>) => void>();
  closed = false;

  constructor(public url: string, public init?: EventSourceInit) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, handler: EventListener) {
    this.listeners.set(type, handler as (event: MessageEvent<string>) => void);
  }

  emitDomain(data: unknown) {
    this.listeners.get("domain")?.({ data: JSON.stringify(data) } as MessageEvent<string>);
  }

  emitRawDomain(data: string) {
    this.listeners.get("domain")?.({ data } as MessageEvent<string>);
  }

  emitReset(data: unknown) {
    this.listeners.get("reset")?.({ data: JSON.stringify(data) } as MessageEvent<string>);
  }

  emitRawReset(data: string) {
    this.listeners.get("reset")?.({ data } as MessageEvent<string>);
  }

  emitStart(data: unknown) {
    this.listeners.get("start")?.({ data: JSON.stringify(data) } as MessageEvent<string>);
  }

  /** Обрыв сети: браузер собирается подключиться сам. */
  dropConnection() {
    this.readyState = 0;
    this.onerror?.();
  }

  /** Сервер ответил ошибкой: сам браузер больше не подключится. */
  refuseConnection() {
    this.readyState = FakeEventSource.CLOSED;
    this.onerror?.();
  }

  close() {
    this.closed = true;
  }
}

function Harness({ enabled, userId }: { enabled: boolean; userId?: number }) {
  useServerEvents(enabled, { userId });
  return null;
}

function AppWithNavigation({ navigateTo }: { navigateTo?: string }) {
  const navigate = useNavigate();

  useEffect(() => {
    if (navigateTo) navigate(navigateTo);
  }, [navigate, navigateTo]);

  return <App />;
}

function mockOnlineStatus(online: boolean) {
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: online,
  });
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

function renderAuthenticatedApp(initialEntry: string, navigateTo?: string) {
  return render(
    <AuthProvider>
      <ResponsiveProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <AppWithNavigation navigateTo={navigateTo} />
        </MemoryRouter>
      </ResponsiveProvider>
    </AuthProvider>
  );
}

describe("useServerEvents", () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    sessionStorage.clear();
    localStorage.clear();
    metadataCache.clear();
    domainEvents.clear();
    mockOnlineStatus(true);
    vi.spyOn(offlineRefresh, "refreshOfflineSnapshots").mockResolvedValue();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens and closes an EventSource when enabled changes", () => {
    const { rerender, unmount } = render(<Harness enabled={true} userId={2} />);
    expect(FakeEventSource.instances[0].url).toBe("/api/events/stream");
    expect(FakeEventSource.instances[0].init).toEqual({ withCredentials: true });

    rerender(<Harness enabled={false} userId={2} />);
    expect(FakeEventSource.instances[0].closed).toBe(true);

    unmount();
  });

  it("closes the EventSource when unmounted while enabled", () => {
    const { unmount } = render(<Harness enabled={true} userId={2} />);

    unmount();

    expect(FakeEventSource.instances[0].closed).toBe(true);
  });

  it("does not open EventSource when enabled is true but userId is undefined", () => {
    render(<Harness enabled={true} />);

    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("opens EventSource with the current user's stored cursor", () => {
    localStorage.setItem(buildSseCursorStorageKey(2), "41");

    render(<Harness enabled={true} userId={2} />);

    expect(FakeEventSource.instances[0].url).toBe("/api/events/stream?since=41");
  });

  it("omits since for malformed stored cursors so the server starts at current tail", () => {
    localStorage.setItem(buildSseCursorStorageKey(2), "1e6");

    render(<Harness enabled={true} userId={2} />);

    expect(FakeEventSource.instances[0].url).toBe("/api/events/stream");
  });

  it("advances the user cursor only after successful application", async () => {
    const handler = vi.fn();
    domainEvents.subscribe("bookDeleted", handler);

    render(<Harness enabled={true} userId={2} />);
    FakeEventSource.instances[0].emitDomain({
      eventId: 5,
      publishedAt: "2026-05-27T08:00:00Z",
      scope: { kind: "library" },
      event: { type: "bookDeleted", payload: { bookId: 7 } },
    });

    await waitFor(() => expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBe("5"));
    expect(handler).toHaveBeenCalledWith({ bookId: 7 });
  });

  it("applies domain events serially before advancing the cursor", async () => {
    const firstApplication = deferred();
    const handler = vi.fn();
    const unregister = registerCursorCriticalServerEventHandler("bookDeleted", (payload) => (
      payload.bookId === 7 ? firstApplication.promise : Promise.resolve()
    ));
    domainEvents.subscribe("bookDeleted", handler);

    try {
      render(<Harness enabled={true} userId={2} />);
      FakeEventSource.instances[0].emitDomain({
        eventId: 5,
        publishedAt: "2026-05-27T08:00:00Z",
        scope: { kind: "library" },
        event: { type: "bookDeleted", payload: { bookId: 7 } },
      });
      FakeEventSource.instances[0].emitDomain({
        eventId: 6,
        publishedAt: "2026-05-27T08:00:01Z",
        scope: { kind: "library" },
        event: { type: "bookDeleted", payload: { bookId: 8 } },
      });

      await waitFor(() => expect(handler).toHaveBeenCalledWith({ bookId: 7 }));
      expect(handler).not.toHaveBeenCalledWith({ bookId: 8 });
      expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBeNull();

      firstApplication.resolve();

      await waitFor(() => expect(handler).toHaveBeenCalledWith({ bookId: 8 }));
      expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBe("6");
    } finally {
      unregister();
    }
  });

  it("closes the stream and does not advance past a failed domain event", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const firstApplication = deferred();
    const handler = vi.fn();
    const unregister = registerCursorCriticalServerEventHandler("bookDeleted", (payload) => (
      payload.bookId === 7 ? firstApplication.promise : Promise.resolve()
    ));
    domainEvents.subscribe("bookDeleted", handler);

    try {
      render(<Harness enabled={true} userId={2} />);
      const source = FakeEventSource.instances[0];
      source.emitDomain({
        eventId: 5,
        publishedAt: "2026-05-27T08:00:00Z",
        scope: { kind: "library" },
        event: { type: "bookDeleted", payload: { bookId: 7 } },
      });
      source.emitDomain({
        eventId: 6,
        publishedAt: "2026-05-27T08:00:01Z",
        scope: { kind: "library" },
        event: { type: "bookDeleted", payload: { bookId: 8 } },
      });

      await waitFor(() => expect(handler).toHaveBeenCalledWith({ bookId: 7 }));
      firstApplication.reject(new Error("apply failed"));

      await waitFor(() => expect(source.closed).toBe(true));
      expect(warn).toHaveBeenCalledTimes(1);
      expect(handler).not.toHaveBeenCalledWith({ bookId: 8 });
      expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBeNull();
    } finally {
      unregister();
    }
  });

  it("does not advance cursor when JSON parse or apply fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const handler = vi.fn();
    domainEvents.subscribe("bookDeleted", handler);

    render(<Harness enabled={true} userId={2} />);
    const source = FakeEventSource.instances[0];
    source.emitRawDomain("{bad json");
    source.emitDomain({
      eventId: 6,
      publishedAt: "2026-05-27T08:00:00Z",
      scope: { kind: "library" },
      event: { type: "bookDeleted", payload: { bookId: "bad" } },
    });

    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(source.closed).toBe(true);
    expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBeNull();
    expect(handler).not.toHaveBeenCalled();
  });

  it("skips duplicate event ids already applied for the same user", () => {
    localStorage.setItem(buildSseCursorStorageKey(2), "5");
    const handler = vi.fn();
    domainEvents.subscribe("bookDeleted", handler);

    render(<Harness enabled={true} userId={2} />);
    FakeEventSource.instances[0].emitDomain({
      eventId: 5,
      publishedAt: "2026-05-27T08:00:00Z",
      scope: { kind: "library" },
      event: { type: "bookDeleted", payload: { bookId: 7 } },
    });

    expect(handler).not.toHaveBeenCalled();
    expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBe("5");
  });

  it("handles reset by clearing metadata and scroll state, refreshing offline snapshots, then storing resumeAfterEventId", async () => {
    metadataCache.set("books", "catalog", { books: [{ id: 1 }], hasMore: false });
    writeScrollEntries([{ url: "/", scrollTop: 100 }]);

    render(<Harness enabled={true} userId={2} />);
    FakeEventSource.instances[0].emitReset({
      reason: "publication_cursor_expired",
      resumeAfterEventId: 44,
    });

    await waitFor(() => expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBe("44"));
    expect(offlineRefresh.refreshOfflineSnapshots).toHaveBeenCalledTimes(1);
    expect(metadataCache.get("books", "catalog")).toBeUndefined();
    expect(readScrollEntries()).toEqual([]);
  });

  it("serializes reset handling after prior domain application", async () => {
    const firstApplication = deferred();
    const unregister = registerCursorCriticalServerEventHandler("bookDeleted", (payload) => (
      payload.bookId === 7 ? firstApplication.promise : Promise.resolve()
    ));
    metadataCache.set("books", "catalog", { books: [{ id: 1 }], hasMore: false });
    writeScrollEntries([{ url: "/", scrollTop: 100 }]);

    try {
      render(<Harness enabled={true} userId={2} />);
      FakeEventSource.instances[0].emitDomain({
        eventId: 5,
        publishedAt: "2026-05-27T08:00:00Z",
        scope: { kind: "library" },
        event: { type: "bookDeleted", payload: { bookId: 7 } },
      });
      FakeEventSource.instances[0].emitReset({
        reason: "publication_cursor_expired",
        resumeAfterEventId: 44,
      });

      expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBeNull();
      expect(metadataCache.get("books", "catalog")).toEqual({ books: [{ id: 1 }], hasMore: false });
      expect(readScrollEntries()).toEqual([
        expect.objectContaining({ url: "/", scrollTop: 100 }),
      ]);

      firstApplication.resolve();

      await waitFor(() => expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBe("44"));
      expect(metadataCache.get("books", "catalog")).toBeUndefined();
      expect(readScrollEntries()).toEqual([]);
    } finally {
      unregister();
    }
  });

  it("does not lower the cursor when a reset resumes after an older event", async () => {
    localStorage.setItem(buildSseCursorStorageKey(2), "50");
    metadataCache.set("books", "catalog", { books: [{ id: 1 }], hasMore: false });

    render(<Harness enabled={true} userId={2} />);
    FakeEventSource.instances[0].emitReset({
      reason: "publication_cursor_expired",
      resumeAfterEventId: 44,
    });

    await waitFor(() => expect(metadataCache.get("books", "catalog")).toBeUndefined());
    expect(offlineRefresh.refreshOfflineSnapshots).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBe("50");
  });

  it("warns and does not write cursor for invalid reset events", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    render(<Harness enabled={true} userId={2} />);
    const source = FakeEventSource.instances[0];
    source.emitReset({
      reason: "other",
      resumeAfterEventId: 44,
    });
    source.emitRawReset("{bad json");

    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(source.closed).toBe(true);
    expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBeNull();
  });

  it("uses separate cursor keys when user id changes and closes the old EventSource", () => {
    localStorage.setItem(buildSseCursorStorageKey(2), "10");
    localStorage.setItem(buildSseCursorStorageKey(3), "20");

    const { rerender } = render(<Harness enabled={true} userId={2} />);
    expect(FakeEventSource.instances[0].url).toBe("/api/events/stream?since=10");

    rerender(<Harness enabled={true} userId={3} />);

    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(FakeEventSource.instances[1].url).toBe("/api/events/stream?since=20");
  });

  it("стирает копии и места прокрутки, когда событие не применилось, и больше не подключается", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    metadataCache.set("books", "catalog", { books: [{ id: 1 }], hasMore: false });
    writeScrollEntries([{ url: "/", scrollTop: 100 }]);

    render(<Harness enabled={true} userId={2} />);
    FakeEventSource.instances[0].emitRawDomain("{bad json");
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(metadataCache.get("books", "catalog")).toBeUndefined();
    expect(readScrollEntries()).toEqual([]);
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].closed).toBe(true);
  });

  describe("сбой применения события", () => {
    const catalog = { books: [{ id: 7, rating: 1 }], hasMore: false };
    const bookDeleted = {
      eventId: 6,
      publishedAt: "2026-05-27T08:00:00Z",
      scope: { kind: "library" },
      event: { type: "bookDeleted", payload: { bookId: 7 } },
    };
    const last = () => FakeEventSource.instances[FakeEventSource.instances.length - 1];

    beforeEach(() => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      localStorage.setItem(buildSseCursorStorageKey(2), "5");
      metadataCache.set("books", "catalog", catalog, {
        context: { kind: "book-list", key: "/", source: "catalog", sort: "addedDesc" },
      });
      writeScrollEntries([{ url: "/", scrollTop: 100 }]);
    });

    it("хранилище браузера отказало в записи копии: копии стёрты, поток работает дальше", async () => {
      registerMetadataCacheHandlers(metadataCache, domainEvents);
      const setItem = sessionStorage.setItem.bind(sessionStorage);
      vi.spyOn(sessionStorage, "setItem").mockImplementation((key, value) => {
        if (key.startsWith(STORAGE_PREFIX)) throw new DOMException("full", "QuotaExceededError");
        setItem(key, value);
      });

      render(<Harness enabled={true} userId={2} />);
      last().emitDomain({
        eventId: 6,
        publishedAt: "2026-05-27T08:00:00Z",
        scope: { kind: "user", userId: 2 },
        event: { type: "bookRatingChanged", payload: { bookId: 7, rating: 5 } },
      });

      await waitFor(() => expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBe("6"));
      expect(metadataCache.get("books", "catalog")).toBeUndefined();
      expect(readScrollEntries()).toEqual([]);
      expect(last().closed).toBe(false);
    });

    it("не удалась чистка офлайн-книг: копии остаются, повторно событие в них не вносится, чистка повторяется", async () => {
      const cleanup = vi.fn().mockRejectedValueOnce(new Error("idb failed")).mockResolvedValue(undefined);
      const unregister = registerCursorCriticalServerEventHandler("bookDeleted", cleanup);
      const published = vi.fn();
      domainEvents.subscribe("bookDeleted", published);

      try {
        const { rerender } = render(<Harness enabled={true} userId={2} />);
        last().emitDomain(bookDeleted);
        await waitFor(() => expect(last().closed).toBe(true));
        expect(metadataCache.get("books", "catalog")).toEqual(catalog);
        expect(readScrollEntries()).toEqual([expect.objectContaining({ url: "/", scrollTop: 100 })]);
        expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBe("5");

        rerender(<Harness enabled={false} userId={2} />);
        rerender(<Harness enabled={true} userId={2} />);
        last().emitDomain(bookDeleted);
        await waitFor(() => expect(localStorage.getItem(buildSseCursorStorageKey(2))).toBe("6"));

        expect(cleanup).toHaveBeenCalledTimes(2);
        expect(published).toHaveBeenCalledTimes(1);
      } finally {
        unregister();
      }
    });

    it("одно и то же неразбираемое событие стирает копии один раз", async () => {
      const broken = { ...bookDeleted, event: { type: "незнакомое", payload: {} } };
      const { rerender } = render(<Harness enabled={true} userId={2} />);
      last().emitDomain(broken);
      await waitFor(() => expect(metadataCache.get("books", "catalog")).toBeUndefined());

      metadataCache.set("books", "catalog", catalog);
      rerender(<Harness enabled={false} userId={2} />);
      rerender(<Harness enabled={true} userId={2} />);
      last().emitDomain(broken);
      await waitFor(() => expect(last().closed).toBe(true));

      expect(metadataCache.get("books", "catalog")).toEqual(catalog);
    });
  });

  describe("переподключение", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    const last = () => FakeEventSource.instances[FakeEventSource.instances.length - 1];

    it("после обрыва копии и места прокрутки остаются, поток продолжается с последнего применённого события", async () => {
      localStorage.setItem(buildSseCursorStorageKey(2),"5");
      metadataCache.set("books", "catalog", { books: [{ id: 1 }], hasMore: false });
      writeScrollEntries([{ url: "/", scrollTop: 100 }]);

      render(<Harness enabled={true} userId={2} />);
      const first = last();
      first.onopen?.();
      first.emitDomain({
        eventId: 6,
        publishedAt: "2026-05-27T08:00:00Z",
        scope: { kind: "library" },
        event: { type: "bookDeleted", payload: { bookId: 7 } },
      });
      await vi.advanceTimersByTimeAsync(0);
      first.dropConnection();
      await vi.advanceTimersByTimeAsync(1_000);

      expect(first.closed).toBe(true);
      expect(FakeEventSource.instances).toHaveLength(2);
      expect(last().url).toBe("/api/events/stream?since=6");
      last().onopen?.();
      expect(metadataCache.get("books", "catalog")).toEqual({ books: [{ id: 1 }], hasMore: false });
      expect(readScrollEntries()).toEqual([expect.objectContaining({ url: "/", scrollTop: 100 })]);
    });

    it("место в журнале, названное сервером при первом входе, запоминается, копии остаются", async () => {
      metadataCache.set("books", "catalog", { books: [{ id: 1 }], hasMore: false });
      writeScrollEntries([{ url: "/", scrollTop: 100 }]);

      render(<Harness enabled={true} userId={2} />);
      last().onopen?.();
      last().emitStart({ resumeAfterEventId: 44 });
      await vi.advanceTimersByTimeAsync(0);
      last().dropConnection();
      await vi.advanceTimersByTimeAsync(1_000);

      expect(last().url).toBe("/api/events/stream?since=44");
      expect(metadataCache.get("books", "catalog")).toEqual({ books: [{ id: 1 }], hasMore: false });
      expect(readScrollEntries()).toEqual([expect.objectContaining({ url: "/", scrollTop: 100 })]);
    });

    it("место в журнале так и не узнали: следующее подключение просит всё с начала", async () => {
      render(<Harness enabled={true} userId={2} />);
      expect(last().url).toBe("/api/events/stream");
      last().dropConnection();
      await vi.advanceTimersByTimeAsync(1_000);

      expect(last().url).toBe("/api/events/stream?since=0");
    });

    it("пока сервер отвечает ошибкой, пауза растёт до 30 секунд и дальше не растёт", async () => {
      vi.spyOn(authApi, "getMe").mockRejectedValue(new ServerError(502, null));
      render(<Harness enabled={true} userId={2} />);

      for (const pause of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
        const count = FakeEventSource.instances.length;
        last().refuseConnection();
        await vi.advanceTimersByTimeAsync(pause - 1);
        expect(FakeEventSource.instances).toHaveLength(count);
        await vi.advanceTimersByTimeAsync(1);
        expect(FakeEventSource.instances).toHaveLength(count + 1);
      }
    });

    it("соединение, которое открывается и сразу рвётся, паузу не сбрасывает, прожившее минуту — сбрасывает", async () => {
      render(<Harness enabled={true} userId={2} />);
      last().onopen?.();
      last().dropConnection();
      await vi.advanceTimersByTimeAsync(1_000);
      last().onopen?.();
      last().dropConnection();
      await vi.advanceTimersByTimeAsync(1_999);
      expect(FakeEventSource.instances).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeEventSource.instances).toHaveLength(3);

      last().onopen?.();
      await vi.advanceTimersByTimeAsync(60_000);
      last().dropConnection();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(FakeEventSource.instances).toHaveLength(4);
    });

    it("вход истёк: больше не подключается, копии остаются", async () => {
      const getMe = vi.spyOn(authApi, "getMe").mockRejectedValue(new UnauthenticatedError(401, null));
      metadataCache.set("books", "catalog", { books: [{ id: 1 }], hasMore: false });

      render(<Harness enabled={true} userId={2} />);
      last().refuseConnection();
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(getMe).toHaveBeenCalledTimes(1);
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(metadataCache.get("books", "catalog")).toBeDefined();
    });

    describe("человек вернулся на страницу", () => {
      const returnToPage = () => document.dispatchEvent(new Event("visibilitychange"));

      /** Пять обрывов подряд: следующая попытка — через 16 секунд. */
      async function failFiveTimes() {
        for (const pause of [1_000, 2_000, 4_000, 8_000]) {
          last().dropConnection();
          await vi.advanceTimersByTimeAsync(pause);
        }
        last().dropConnection();
        await vi.advanceTimersByTimeAsync(0);
      }

      it("отложенное подключение не ждёт остатка паузы, паузы снова начинаются с секунды", async () => {
        render(<Harness enabled={true} userId={2} />);
        await failFiveTimes();
        expect(FakeEventSource.instances).toHaveLength(5);

        returnToPage();
        expect(FakeEventSource.instances).toHaveLength(6);

        last().dropConnection();
        await vi.advanceTimersByTimeAsync(1_000);
        expect(FakeEventSource.instances).toHaveLength(7);
      });

      it("второе возвращение подряд тоже не ждёт, но пока попытка идёт, новой не начинает", async () => {
        render(<Harness enabled={true} userId={2} />);
        await failFiveTimes();
        returnToPage();
        returnToPage();
        expect(FakeEventSource.instances).toHaveLength(6);

        last().dropConnection();
        returnToPage();
        expect(FakeEventSource.instances).toHaveLength(7);
      });

      it("обрыв, о котором браузер сообщил после возвращения, тоже ждёт секунду", async () => {
        render(<Harness enabled={true} userId={2} />);
        await failFiveTimes();
        await vi.advanceTimersByTimeAsync(16_000);
        expect(FakeEventSource.instances).toHaveLength(6);

        returnToPage();
        last().dropConnection();
        await vi.advanceTimersByTimeAsync(1_000);

        expect(FakeEventSource.instances).toHaveLength(7);
      });

      // Ловит подключение без проверки, что поток оборван, и подписку без проверки, что страница видна.
      it("исправный поток не переоткрывается, уход со страницы ничего не ускоряет", async () => {
        render(<Harness enabled={true} userId={2} />);
        last().onopen?.();
        returnToPage();
        expect(FakeEventSource.instances).toHaveLength(1);

        last().dropConnection();
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        returnToPage();
        expect(FakeEventSource.instances).toHaveLength(1);
      });

      // Ловит закрытие потока, забывшее снять подписку на возвращение.
      it("после размонтирования не подключается", async () => {
        const { unmount } = render(<Harness enabled={true} userId={2} />);
        last().dropConnection();
        await vi.advanceTimersByTimeAsync(0);
        unmount();
        returnToPage();

        expect(FakeEventSource.instances).toHaveLength(1);
      });
    });

    // Два теста ловят закрытие потока, забывшее снять таймер.
    it("размонтирование отменяет отложенное подключение", async () => {
      const { unmount } = render(<Harness enabled={true} userId={2} />);
      last().dropConnection();
      unmount();
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(FakeEventSource.instances).toHaveLength(1);
    });

    it("уход сети отменяет отложенное подключение", async () => {
      const { rerender } = render(<Harness enabled={true} userId={2} />);
      last().dropConnection();
      rerender(<Harness enabled={false} userId={2} />);
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(FakeEventSource.instances).toHaveLength(1);
    });

    // Ловит таймер, поставленный после ответа о входе без проверки, что поток уже закрыт.
    it("смена человека отменяет подключение прежнего, даже если ответ о входе ещё в пути", async () => {
      const session = deferred<never>();
      vi.spyOn(authApi, "getMe").mockReturnValue(session.promise);
      const { rerender } = render(<Harness enabled={true} userId={2} />);
      last().refuseConnection();
      rerender(<Harness enabled={true} userId={3} />);
      session.reject(new ServerError(502, null));
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(FakeEventSource.instances).toHaveLength(2);
    });
  });

  it("keeps persisted metadata and scroll state across normal disable and enable", () => {
    metadataCache.set("books", "catalog", { books: [{ id: 1 }], hasMore: false });
    writeScrollEntries([{ url: "/", scrollTop: 100 }]);

    const { rerender } = render(<Harness enabled={true} userId={2} />);
    FakeEventSource.instances[0].onopen?.();

    rerender(<Harness enabled={false} userId={2} />);
    expect(FakeEventSource.instances[0].closed).toBe(true);

    rerender(<Harness enabled={true} userId={2} />);
    FakeEventSource.instances[1].onopen?.();

    expect(metadataCache.get("books", "catalog")).toEqual({ books: [{ id: 1 }], hasMore: false });
    expect(readScrollEntries()).toEqual([
      expect.objectContaining({ url: "/", scrollTop: 100 }),
    ]);
  });

  it.each([
    ["/"],
    ["/admin"],
    ["/upload"],
    ["/book/7/edit"],
    ["/book/7/read/epub"],
  ])("installs one EventSource for authenticated route %s", async (route) => {
    renderAuthenticatedApp(route);

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    expect(FakeEventSource.instances[0].url).toBe("/api/events/stream");
  });

  it("does not install an EventSource when auth has no user", async () => {
    server.use(http.get("/api/auth/me", () => new HttpResponse(null, { status: 401 })));

    renderAuthenticatedApp("/");

    await waitFor(() => expect(document.body.textContent).not.toContain("Загрузка"));
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("keeps one EventSource when navigating between shell and reader routes", async () => {
    const { rerender } = renderAuthenticatedApp("/");
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const first = FakeEventSource.instances[0];

    rerender(
      <AuthProvider>
        <ResponsiveProvider>
          <MemoryRouter initialEntries={["/"]}>
            <AppWithNavigation navigateTo="/book/7/read/epub" />
          </MemoryRouter>
        </ResponsiveProvider>
      </AuthProvider>
    );

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    expect(first.closed).toBe(false);
  });

  it("clears persisted metadata and scroll state when PWA offline shell reconnects", async () => {
    sessionStorage.setItem("librarium_pwa_debug", "1");
    metadataCache.set("books", "catalog", { books: [{ id: 1 }], hasMore: false });
    writeScrollEntries([{ url: "/", scrollTop: 100 }]);

    renderAuthenticatedApp("/");
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].onopen?.();

    expect(metadataCache.get("books", "catalog")).toEqual({ books: [{ id: 1 }], hasMore: false });
    expect(readScrollEntries()).toEqual([
      expect.objectContaining({ url: "/", scrollTop: 100 }),
    ]);

    act(() => {
      mockOnlineStatus(false);
      globalThis.dispatchEvent(new Event("offline"));
    });

    await waitFor(() => expect(FakeEventSource.instances[0].closed).toBe(true));

    act(() => {
      mockOnlineStatus(true);
      globalThis.dispatchEvent(new Event("online"));
    });

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    FakeEventSource.instances[1].onopen?.();

    expect(metadataCache.get("books", "catalog")).toBeUndefined();
    expect(readScrollEntries()).toEqual([expect.objectContaining({ url: "/", scrollTop: 0 })]);
  });

  it("clears persisted metadata and scroll state when app starts offline and first opens online", async () => {
    sessionStorage.setItem("librarium_pwa_debug", "1");
    mockOnlineStatus(false);
    metadataCache.set("books", "catalog", { books: [{ id: 1 }], hasMore: false });
    writeScrollEntries([{ url: "/", scrollTop: 100 }]);

    renderAuthenticatedApp("/");

    await waitFor(() => expect(document.body.textContent).not.toContain("Загрузка"));
    expect(FakeEventSource.instances).toHaveLength(0);

    act(() => {
      mockOnlineStatus(true);
      globalThis.dispatchEvent(new Event("online"));
    });

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].onopen?.();

    expect(metadataCache.get("books", "catalog")).toBeUndefined();
    expect(readScrollEntries()).toEqual([expect.objectContaining({ url: "/", scrollTop: 0 })]);
  });
});
