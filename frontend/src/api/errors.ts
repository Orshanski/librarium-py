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
    readonly detail: string,
    message?: string,
  ) {
    super(message ?? detail);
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
  // debug/logging only). The base-class `detail: string` invariant is
  // preserved by serializing the array.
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
  const detail = (body as { detail?: unknown } | null)?.detail;

  if (status === 422) {
    return new ValidationError(Array.isArray(detail) ? (detail as PydanticDetailItem[]) : []);
  }

  const detailString = typeof detail === "string" ? detail : `HTTP ${status}`;

  switch (status) {
    case 401:
      return new UnauthenticatedError(401, detailString);
    case 403:
      return new ForbiddenError(403, detailString);
    case 404:
      return new NotFoundError(404, detailString);
    case 409:
      return new ConflictError(409, detailString);
    case 413:
      // Отвечает прокси, до приложения запрос не доходит: объяснения в ответе нет.
      return new TooLargeError(413, "Файл слишком большой");
    case 502:
      // Без объяснения 502 отвечает прокси: недоступен сам сервер.
      return typeof detail === "string" ? new UpstreamError(502, detail) : new ServerError(502, detailString);
  }

  return status >= 500 ? new ServerError(status, detailString) : new UnknownError(status, detailString);
}
