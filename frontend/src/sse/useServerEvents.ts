import { useEffect } from "react";
import { getMe } from "@/api/endpoints/auth";
import { UnauthenticatedError } from "@/api/errors";
import { clearServerCopies } from "@/cache/clear-server-copies";
import { refreshOfflineSnapshots } from "@/utils/offline-metadata-refresh";
import { isEventCursor, readLastAppliedEventId, writeLastAppliedEventId } from "./cursor";
import { applyServerEvent } from "./server-events";

const FIRST_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 30_000;
/** Соединение, прожившее столько, считается исправным: следующая пауза снова наименьшая. */
const STABLE_CONNECTION_MS = 60_000;
/** Возвращение на страницу ускоряет подключение не чаще: иначе быстрые переключения дали бы частые запросы. */
const RETURN_INTERVAL_MS = 30_000;

type UseServerEventsOptions = {
  userId?: number;
};

export function useServerEvents(enabled: boolean, { userId }: UseServerEventsOptions = {}): void {
  useEffect(() => {
    if (!enabled || userId === undefined) return;
    return openEventStream(userId);
  }, [enabled, userId]);
}

/** Держит поток событий открытым; возвращает функцию, которая его закрывает. */
function openEventStream(userId: number): () => void {
  let events: EventSource;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectDelay = FIRST_RECONNECT_DELAY_MS;
  let lastReturnAt = -Infinity;
  let closed = false;
  let chain = Promise.resolve();

  const close = () => {
    closed = true;
    document.removeEventListener("visibilitychange", onVisibilityChange);
    clearTimeout(reconnectTimer);
    events.close();
  };

  const enqueue = (task: () => Promise<void>, warning: string) => {
    chain = chain.then(async () => {
      if (closed) return;
      try {
        await task();
      } catch (error) {
        console.warn(warning, error);
        if (closed) return;
        close();
        clearServerCopies();
      }
    });
  };

  const applyDomainEvent = async (data: string) => {
    const raw = JSON.parse(data);
    const lastApplied = readLastAppliedEventId(userId);
    if (typeof raw?.eventId === "number" && lastApplied !== null && raw.eventId <= lastApplied) return;
    const envelope = await applyServerEvent(raw);
    if (!closed) writeLastAppliedEventId(userId, envelope.eventId);
  };

  const applyStart = async (data: string) => {
    writeLastAppliedEventId(userId, parseResumeAfter(JSON.parse(data)));
  };

  const applyReset = async (data: string) => {
    const raw = JSON.parse(data);
    if (raw?.reason !== "publication_cursor_expired") throw new Error("bad server reset event");
    const resumeAfter = parseResumeAfter(raw);
    clearServerCopies();
    await refreshOfflineSnapshots();
    if (!closed) writeLastAppliedEventId(userId, resumeAfter);
  };

  const reconnectLater = async (refused: boolean, lifetime: number) => {
    if (lifetime >= STABLE_CONNECTION_MS) reconnectDelay = FIRST_RECONNECT_DELAY_MS;
    if (refused && await isSessionExpired()) return;
    if (closed) return;
    reconnectTimer = setTimeout(reconnect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_DELAY_MS);
  };

  const reconnect = () => {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
    connect(readLastAppliedEventId(userId) ?? 0);
  };

  const onVisibilityChange = () => {
    if (document.visibilityState !== "visible" || Date.now() - lastReturnAt < RETURN_INTERVAL_MS) return;
    lastReturnAt = Date.now();
    reconnectDelay = FIRST_RECONNECT_DELAY_MS;
    if (reconnectTimer !== undefined) reconnect();
  };

  const connect = (since: number | null) => {
    const url = since === null ? "/api/events/stream" : `/api/events/stream?since=${since}`;
    const source = new EventSource(url, { withCredentials: true });
    events = source;
    let openedAt: number | undefined;

    const listen = (type: string, apply: (data: string) => Promise<void>, warning: string) => {
      source.addEventListener(type, (message) => {
        enqueue(() => apply((message as MessageEvent<string>).data), warning);
      });
    };
    listen("start", applyStart, "Failed to handle server start event");
    listen("domain", applyDomainEvent, "Failed to dispatch server event");
    listen("reset", applyReset, "Failed to handle server reset event");

    source.onopen = () => {
      openedAt = Date.now();
    };

    // Сам браузер подключился бы по прежнему адресу, со старым since, а после ответа с ошибкой не подключился бы вовсе.
    source.onerror = () => {
      const refused = source.readyState === EventSource.CLOSED;
      source.close();
      void reconnectLater(refused, openedAt === undefined ? 0 : Date.now() - openedAt);
    };
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  connect(readLastAppliedEventId(userId));
  return close;
}

function parseResumeAfter(raw: { resumeAfterEventId?: unknown } | null): number {
  const eventId = raw?.resumeAfterEventId;
  if (!isEventCursor(eventId)) throw new Error("bad server event cursor");
  return eventId;
}

/** Код ответа поток не сообщает, поэтому о входе спрашивается отдельно. */
async function isSessionExpired(): Promise<boolean> {
  try {
    await getMe();
    return false;
  } catch (error) {
    return error instanceof UnauthenticatedError;
  }
}
