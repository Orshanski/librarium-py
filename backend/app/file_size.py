"""Размер файла в тексте для человека; на страницах то же пишет `utils/format-size.ts`."""
from .exceptions import BadInputError

_MEGABYTE = 1024 * 1024


def format_size(size: int) -> str:
    if size >= _MEGABYTE:
        tenths = _round_half_up(size * 10, _MEGABYTE)
        return f"{tenths // 10}.{tenths % 10} МБ"
    return f"{_round_half_up(size, 1024)} КБ"


def _round_half_up(size: int, unit: int) -> int:
    # Встроенное округление половину округляет к чётному, а на странице она идёт вверх.
    return (2 * size + unit) // (2 * unit)


def too_large(what: str, size: int | None, limit: int) -> BadInputError:
    """`size` — None, если файл не дочитан и его размер неизвестен.

    Тот же текст до отправки файла показывает `hooks/useTempUpload.ts`.
    """
    named = "" if size is None else f": {format_size(size)}"
    return BadInputError(f"{what} слишком большой{named}, можно не больше {format_size(limit)}")
