const CURSOR_PREFIX = "librarium_sse_last_applied_event_id:user:";
const DECIMAL_CURSOR_PATTERN = /^(0|[1-9]\d*)$/;

export function buildSseCursorStorageKey(userId: number): string {
  return `${CURSOR_PREFIX}${userId}`;
}

export function isEventCursor(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function readLastAppliedEventId(userId: number): number | null {
  try {
    const raw = localStorage.getItem(buildSseCursorStorageKey(userId));
    if (raw === null) return null;
    if (!DECIMAL_CURSOR_PATTERN.test(raw)) return null;

    const parsed = Number(raw);
    return isEventCursor(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeLastAppliedEventId(userId: number, eventId: number): void {
  if (!isEventCursor(eventId)) return;

  try {
    const current = readLastAppliedEventId(userId) ?? 0;
    localStorage.setItem(buildSseCursorStorageKey(userId), String(Math.max(current, eventId)));
  } catch {
    // Storage may be unavailable in private or restricted browser contexts.
  }
}

// Отдельно от последнего применённого события: копии обновляются раньше, чем заканчивается чистка офлайн-книг.
// Живёт в sessionStorage, как и сами копии.
const COPIES_PREFIX = "librarium_sse_copies_event_id:user:";

export function copiesIncludeEvent(userId: number, eventId: number): boolean {
  try {
    const raw = sessionStorage.getItem(COPIES_PREFIX + userId);
    return raw !== null && eventId <= Number(raw);
  } catch {
    return false;
  }
}

export function markCopiesIncludeEvent(userId: number, eventId: number): void {
  try {
    sessionStorage.setItem(COPIES_PREFIX + userId, String(eventId));
  } catch {
    // Storage may be unavailable in private or restricted browser contexts.
  }
}
