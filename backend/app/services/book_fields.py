"""Сведения о книге перед записью — общее для создания и правки."""
import sqlite3
from typing import Any, cast

from ..dtos.books import BookUpdateData
from ..exceptions import BadInputError
from ..series_number import parse_series_number
from .entity_resolver import resolve_authors, resolve_series, resolve_tags

_OPTIONAL = ("description", "language", "publisher", "pub_date", "isbn")


def prepare_fields(db: sqlite3.Connection, given: dict[str, Any]) -> BookUpdateData:
    """Поля `given` в том виде, в каком хранятся; автор, серия и жанр, которых ещё нет, заводятся."""
    fields = dict(given)
    if "title" in fields:
        fields["title"] = (fields["title"] or "").strip()
        if not fields["title"]:
            raise BadInputError("У книги нет названия")
    for name in _OPTIONAL:
        if name in fields:
            fields[name] = fields[name] or None
    if isinstance(fields.get("series_number"), str):
        fields["series_number"] = parse_series_number(fields["series_number"])
    if "author_ids" in fields:
        fields["author_ids"] = resolve_authors(db, fields["author_ids"])
    if "tag_ids" in fields:
        fields["tag_ids"] = resolve_tags(db, fields["tag_ids"])
    if "series_id" in fields:
        fields["series_id"] = resolve_series(db, fields["series_id"])
    return cast(BookUpdateData, fields)
