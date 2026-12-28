import { ApiError, OfflineError, ServerError, UnauthenticatedError, ValidationError } from "./errors";

export interface ErrorReason {
  /** Предложение для человека, без точки в конце. */
  text: string;
  /** Тот же запрос без изменений может пройти. */
  canRetry: boolean;
}

export function errorReason(err: unknown): ErrorReason {
  if (err instanceof OfflineError) return { text: "Нет связи с сервером", canRetry: true };
  if (err instanceof ServerError) return { text: "Ошибка на сервере", canRetry: true };
  if (err instanceof UnauthenticatedError) return { text: "Нужно войти заново", canRetry: true };
  if (err instanceof ValidationError) return { text: "Сервер не принял данные, проверьте заполнение", canRetry: false };
  if (err instanceof ApiError) return { text: err.detail, canRetry: false };
  return { text: "Неизвестная ошибка", canRetry: true };
}
