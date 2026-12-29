const CURSOR_PREFIX = "librarium_sse_last_applied_event_id:user:";
const COPIES_PREFIX = "librarium_sse_copies_event_id:user:";
const DECIMAL_CURSOR_PATTERN = /^(0|[1-9]\d*)$/;

type StorageName = "localStorage" | "sessionStorage";

export function buildSseCursorStorageKey(userId: number): string {
  return `${CURSOR_PREFIX}${userId}`;
}

export function isEventCursor(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function readLastAppliedEventId(userId: number): number | null {
  return readEventId("localStorage", buildSseCursorStorageKey(userId));
}

export function writeLastAppliedEventId(userId: number, eventId: number): void {
  writeEventId("localStorage", buildSseCursorStorageKey(userId), eventId);
}

// Отдельно от последнего применённого события: копии обновляются раньше, чем заканчивается чистка офлайн-книг.
// Живёт в sessionStorage, как и сами копии.
export function copiesIncludeEvent(userId: number, eventId: number): boolean {
  const included = readEventId("sessionStorage", COPIES_PREFIX + userId);
  return included !== null && eventId <= included;
}

export function markCopiesIncludeEvent(userId: number, eventId: number): void {
  writeEventId("sessionStorage", COPIES_PREFIX + userId, eventId);
}

function readEventId(storage: StorageName, key: string): number | null {
  try {
    const raw = globalThis[storage].getItem(key);
    if (raw === null) return null;
    if (!DECIMAL_CURSOR_PATTERN.test(raw)) return null;

    const parsed = Number(raw);
    return isEventCursor(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeEventId(storage: StorageName, key: string, eventId: number): void {
  if (!isEventCursor(eventId)) return;

  try {
    const current = readEventId(storage, key) ?? 0;
    globalThis[storage].setItem(key, String(Math.max(current, eventId)));
  } catch {
    // Storage may be unavailable in private or restricted browser contexts.
  }
}
