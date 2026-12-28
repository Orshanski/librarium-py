/**
 * Normalized error model for the typed API client.
 *
 * - Network/transport errors map to OfflineError (no response available).
 * - HTTP 4xx/5xx map to concrete ApiError subclasses by status.
 * - Pydantic 422 keeps `detail` as a list of {type, loc, msg} items
 *   (FastAPI's native validation shape).
 * - AbortError (from AbortController) is NOT mapped — client rethrows
 *   the native DOMException. Callers identify via `error.name === "AbortError"`.
 */

export interface PydanticDetailItem {
  type: string;
  loc: (string | number)[];
  msg: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** Объяснение для человека; null — его нет. */
    readonly detail: string | null,
    message?: string,
  ) {
    super(message ?? detail ?? `HTTP ${status}`);
    this.name = this.constructor.name;
  }
}

export class OfflineError extends Error {
  constructor(message = "Offline or network unreachable") {
    super(message);
    this.name = this.constructor.name;
  }
}

/** Книгу без сети открыть нельзя; `message` — предложение для человека. */
export class OfflineBookError extends Error {}

export class UnauthenticatedError extends ApiError {}
export class ForbiddenError extends ApiError {}
export class NotFoundError extends ApiError {}
export class ConflictError extends ApiError {}

export class ValidationError extends ApiError {
  // Consumers MUST read `fields` (typed), NOT `detail` (JSON-stringified for
  // debug/logging only).
  constructor(readonly fields: PydanticDetailItem[], message = "Validation failed") {
    super(422, JSON.stringify(fields), message);
  }
}

export class TooLargeError extends ApiError {}
export class ServerError extends ApiError {}
/** Отказала внешняя служба, к которой обратился сервер; `detail` — его объяснение. */
export class UpstreamError extends ApiError {}
export class UnknownError extends ApiError {}

/** Ошибка по ответу сервера; `body` — разобранный JSON, null — ответ не JSON. */
export function responseError(status: number, body: unknown): ApiError {
  const given = (body as { detail?: unknown } | null)?.detail;

  if (status === 422) {
    return new ValidationError(Array.isArray(given) ? (given as PydanticDetailItem[]) : []);
  }

  const detail = typeof given === "string" ? given : null;

  switch (status) {
    case 401:
      return new UnauthenticatedError(401, detail);
    case 403:
      return new ForbiddenError(403, detail);
    case 404:
      return new NotFoundError(404, detail);
    case 409:
      return new ConflictError(409, detail);
    case 413:
      // Отвечает прокси, до приложения запрос не доходит: объяснения в ответе нет.
      return new TooLargeError(413, "Файл слишком большой");
    case 502:
      // Без объяснения 502 отвечает прокси: недоступен сам сервер.
      return detail === null ? new ServerError(502, null) : new UpstreamError(502, detail);
  }

  return status >= 500 ? new ServerError(status, detail) : new UnknownError(status, detail);
}
