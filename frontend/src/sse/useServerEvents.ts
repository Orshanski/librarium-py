import { useEffect } from "react";
import { getMe } from "@/api/endpoints/auth";
import { UnauthenticatedError } from "@/api/errors";
import { clearServerCopies } from "@/cache/clear-server-copies";
import { refreshOfflineSnapshots } from "@/utils/offline-metadata-refresh";
import { onPageReturn } from "@/utils/page-return";
import {
  copiesIncludeEvent,
  isEventCursor,
  markCopiesIncludeEvent,
  readLastAppliedEventId,
  writeLastAppliedEventId,
} from "./cursor";
import { applyServerEvent } from "./server-events";

const FIRST_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 30_000;
/** Соединение, прожившее столько, считается исправным: следующая пауза снова наименьшая. */
const STABLE_CONNECTION_MS = 60_000;

type UseServerEventsOptions = {
  userId?: number;
};

export function useServerEvents(enabled: boolean, { userId }: UseServerEventsOptions = {}): void {
  useEffect(() => {
    if (!enabled || userId === undefined) return;
    return openEventStream(userId);
  }, [enabled, userId]);
}

function openEventStream(userId: number): () => void {
  let events: EventSource;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectDelay = FIRST_RECONNECT_DELAY_MS;
  let closed = false;
  let chain = Promise.resolve();

  const close = () => {
    closed = true;
    stopListeningForReturn();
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
        if (!closed) close();
      }
    });
  };

  const applyDomainEvent = async (data: string) => {
    let eventId: unknown;
    let inCopies = false;
    try {
      const raw = JSON.parse(data);
      eventId = raw?.eventId;
      if (isEventCursor(eventId)) {
        const lastApplied = readLastAppliedEventId(userId);
        if (lastApplied !== null && eventId <= lastApplied) return;
        inCopies = copiesIncludeEvent(userId, eventId);
      }
      const envelope = await applyServerEvent(raw, {
        inCopies,
        onCopiesUpdated: () => {
          inCopies = true;
          if (isEventCursor(eventId)) markCopiesIncludeEvent(userId, eventId);
        },
      });
      if (!closed) writeLastAppliedEventId(userId, envelope.eventId);
    } catch (error) {
      if (!inCopies) {
        clearServerCopies();
        // Без отметки то же событие стирало бы копии при каждой загрузке страницы.
        if (isEventCursor(eventId)) markCopiesIncludeEvent(userId, eventId);
      }
      throw error;
    }
  };

  const applyStart = async (data: string) => {
    writeLastAppliedEventId(userId, parseResumeAfter(JSON.parse(data)));
  };

  const applyReset = async (data: string) => {
    clearServerCopies();
    const raw = JSON.parse(data);
    if (raw?.reason !== "publication_cursor_expired") throw new Error("bad server reset event");
    const resumeAfter = parseResumeAfter(raw);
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

  const stopListeningForReturn = onPageReturn(() => {
    reconnectDelay = FIRST_RECONNECT_DELAY_MS;
    if (reconnectTimer !== undefined) reconnect();
  });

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
