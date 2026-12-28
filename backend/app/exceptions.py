"""Canonical domain exceptions для Librarium.

Семь классов — один на HTTP статус; `OpdsAuthRequired` — тот же 401, но с телом
по правилам OPDS, `DamagedBookError` — 400 с одним текстом на все форматы. Наследование от builtin (где оно есть)
сохраняет совместимость с `except ValueError|LookupError|...` в сервисах, но
middleware ловит только custom-типы — случайный `raise ValueError(...)` НЕ
превратится в 400.
"""


class BadInputError(ValueError):
    """Domain validation error — malformed input или нарушение business-rule. → 400."""


class DamagedBookError(BadInputError):
    """Файл книги не читается. → 400."""

    def __init__(self) -> None:
        super().__init__("Файл книги повреждён")


class NotFoundError(LookupError):
    """Domain entity не найдена. → 404.

    Наследование от LookupError, но НЕ от KeyError/IndexError — handler на
    NotFoundError не ловит случайный dict/list lookup в коде.
    """


class ConflictError(FileExistsError):
    """Domain conflict — entity существует / duplicate / rule violation. → 409."""


class ForbiddenError(PermissionError):
    """Access denied доменной политикой (SSRF whitelist, etc.). → 403.

    Отличается от AuthError: ForbiddenError — 'знаю кто ты, нельзя',
    AuthError — 'не знаю кто ты' / 'токен невалиден'.
    """


class AuthError(Exception):
    """Authentication failure — нет/невалидный токен, credentials. → 401."""


class OpdsAuthRequired(AuthError):
    """Нет годного токена в каталоге OPDS. → 401 с документом аутентификации OPDS."""


class RateLimitError(Exception):
    """Rate limit hit (login throttle etc.). → 429."""


class UpstreamError(Exception):
    """Внешняя служба недоступна или отказала; её собственный статус наружу не уходит. → 502."""
