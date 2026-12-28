import {
  ApiError, OfflineBookError, OfflineError, ServerError, UnauthenticatedError, UpstreamError, ValidationError,
} from "./errors";

export interface ErrorReason {
  /** Предложение для человека, без точки в конце. */
  text: string;
  /** Тот же запрос без изменений может пройти. */
  canRetry: boolean;
}

export function errorReason(err: unknown): ErrorReason {
  if (err instanceof OfflineError) return { text: "Нет связи с сервером", canRetry: true };
  if (err instanceof OfflineBookError) return { text: err.message, canRetry: false };
  if (err instanceof ServerError) return { text: "Ошибка на сервере", canRetry: true };
  if (err instanceof UnauthenticatedError) return { text: "Нужно войти заново", canRetry: true };
  if (err instanceof ValidationError) return { text: "Сервер не принял данные, проверьте заполнение", canRetry: false };
  if (err instanceof ApiError) {
    if (err.detail === null) return { text: "Сервер отклонил запрос", canRetry: true };
    return { text: err.detail, canRetry: err instanceof UpstreamError };
  }
  return { text: "Неизвестная ошибка", canRetry: true };
}

/** `failed` — что не вышло: «Не удалось удалить книгу». Нужно там, где этого не видно по месту на экране. */
export function failureText(failed: string, err: unknown): string {
  return `${failed}. ${errorReason(err).text}`;
}
