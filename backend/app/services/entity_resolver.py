import sqlite3
from collections.abc import Callable

from ..dal.authors import get_or_create_author
from ..dal.series import get_or_create_series
from ..dal.tags import get_or_create_tag


def _resolve(raw: str | list | None, get_or_create: Callable[[str], int]) -> list[int]:
    """`raw` — имена через запятую или список, где имя или уже известный номер; пустые имена пропускаются."""
    values = raw.split(",") if isinstance(raw, str) else raw or []
    names = [value.strip() if isinstance(value, str) else value for value in values]
    return [get_or_create(name) if isinstance(name, str) else name for name in names if name != ""]


def resolve_authors(db: sqlite3.Connection, raw: str | list | None) -> list[int]:
    return _resolve(raw, lambda name: get_or_create_author(db, name))


def resolve_tags(db: sqlite3.Connection, raw: str | list | None) -> list[int]:
    return _resolve(raw, lambda name: get_or_create_tag(db, name))


def resolve_series(db: sqlite3.Connection, raw: str | int | None) -> int | None:
    """Resolve series from string name, int ID, or None."""
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        return None
    if isinstance(raw, str):
        return get_or_create_series(db, raw.strip())
    return raw
