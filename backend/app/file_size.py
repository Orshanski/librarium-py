"""Размер файла в тексте для человека; на страницах то же пишет `utils/format-size.ts`."""
from .exceptions import BadInputError

_MEGABYTE = 1024 * 1024


def format_size(size: int) -> str:
    if size >= _MEGABYTE:
        return f"{size / _MEGABYTE:.1f} МБ"
    return f"{size / 1024:.0f} КБ"


def too_large(what: str, size: int, limit: int) -> BadInputError:
    return BadInputError(f"{what} слишком большой: {format_size(size)}, можно не больше {format_size(limit)}")
