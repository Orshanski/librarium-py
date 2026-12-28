import logging
import sqlite3
from collections.abc import Sequence
from typing import Any, cast

from ..dal import books as dal
from ..dtos.books import (
    BookDetailResponse, BookFileLookup, BookListResponse, BookUpdateData, UpdateBookBody,
)
from ..events import EventScope, publish_domain_event_after_commit
from ..logging_utils import safe as safe_log
from . import cover_service, filters_service, recap_service, thumb
from ..dtos.book_card import BookCardItem
from .book_file_writer import (
    forget_temp_after_commit, formats_taken_error, place_books, taken_formats, temp_books,
)
from .book_folder import change_folder, delete_folder
from .book_item_builder import row_to_book_card_item, row_to_book_detail_item
from .entity_resolver import resolve_authors, resolve_series, resolve_tags
from .temp_cleanup import temp_cover

log = logging.getLogger("librarium.services.books")

_BOOK_UPDATE_EVENT_FIELDS = {
    "title": "title",
    "description": "description",
    "publisher": "publisher",
    "pub_date": "pubDate",
    "isbn": "identifiers",
    "author_ids": "authors",
    "series_id": "series",
    "series_number": "seriesNumber",
    "tag_ids": "tags",
    "language": "language",
}

_USER_SCOPED_BOOK_EVENT_FIELDS = {
    "rating",
    "isRead",
    "is_read",
    "isHidden",
    "is_hidden",
    "hidden",
}


def _library_event_payload_parts(response: BookDetailResponse) -> tuple[dict[str, object], dict[str, object]]:
    """Книга без user-полей + снимок детали для library-события.

    Событие летит всем пользователям, поэтому rating/isRead автора правки
    вычищаются и из book, и из detail.book.
    """
    dump = response.model_dump(mode="json", by_alias=True)
    book = {
        key: value
        for key, value in dump["book"].items()
        if key not in _USER_SCOPED_BOOK_EVENT_FIELDS
    }
    detail: dict[str, object] = {
        "book": book,
        "files": dump["files"],
        "identifiers": dump["identifiers"],
    }
    return book, detail


def _book_updated_payload(response: BookDetailResponse, changed_fields: list[str]) -> dict[str, object]:
    book, detail = _library_event_payload_parts(response)
    return {"book": book, "changedFields": changed_fields, "detail": detail}


def added_files_payload(
    db: sqlite3.Connection, book_id: int, user_id: int, *, cover_changed: bool,
) -> dict[str, object]:
    """Событие bookUpdated о новых файлах книги."""
    changed_fields = _changed_book_fields([], files_changed=True, cover_changed=cover_changed)
    return _book_updated_payload(get_book(db, book_id, user_id), changed_fields)


def _current_isbn(detail: BookDetailResponse) -> str | None:
    for identifier in detail.identifiers:
        if identifier.type == "isbn":
            return identifier.value
    return None


def _metadata_changed_fields(
    body: UpdateBookBody,
    data: BookUpdateData,
    current: BookDetailResponse,
) -> list[str]:
    changed: list[str] = []
    for field_name, event_field in _BOOK_UPDATE_EVENT_FIELDS.items():
        if field_name not in body.model_fields_set:
            continue
        if _metadata_field_changed(field_name, data, current):
            changed.append(event_field)
    return changed


def _metadata_field_changed(
    field_name: str,
    data: BookUpdateData,
    current: BookDetailResponse,
) -> bool:
    if field_name == "isbn":
        return (data.get("isbn") or None) != _current_isbn(current)
    if field_name == "author_ids":
        return set(data.get("author_ids", [])) != {author.id for author in current.book.authors}
    if field_name == "tag_ids":
        return set(data.get("tag_ids", [])) != {tag.id for tag in current.book.tags}
    if field_name == "series_id":
        current_series_id = current.book.series.id if current.book.series else None
        return data.get("series_id") != current_series_id
    return data.get(field_name) != getattr(current.book, field_name)


def _changed_book_fields(
    metadata_fields: list[str],
    *,
    files_changed: bool,
    cover_changed: bool,
) -> list[str]:
    fields = list(metadata_fields)
    if files_changed:
        fields.append("files")
    if cover_changed:
        fields.append("coverPath")
    return fields


def _unique_ints(values: Sequence[int | None]) -> list[int]:
    result: list[int] = []
    for value in values:
        if value is not None and value not in result:
            result.append(value)
    return result


def _unique_strings(values: list[str | None]) -> list[str]:
    result: list[str] = []
    for value in values:
        if value and value not in result:
            result.append(value)
    return result


def _membership_affected_payload(
    changed_fields: list[str],
    previous: BookDetailResponse,
    current: BookDetailResponse,
) -> dict[str, object] | None:
    affected: dict[str, object] = {}
    if "authors" in changed_fields:
        affected["authorIds"] = _unique_ints(
            [author.id for author in previous.book.authors]
            + [author.id for author in current.book.authors]
        )
    if "series" in changed_fields:
        affected["seriesIds"] = _unique_ints([
            previous.book.series.id if previous.book.series else None,
            current.book.series.id if current.book.series else None,
        ])
    if "tags" in changed_fields:
        affected["tagIds"] = _unique_ints(
            [tag.id for tag in previous.book.tags]
            + [tag.id for tag in current.book.tags]
        )
    if "language" in changed_fields:
        affected["languages"] = _unique_strings([previous.book.language, current.book.language])
    return affected or None


def delete_book(db: sqlite3.Connection, book_id: int) -> None:
    """Delete book. FS first, then DB.

    Intentionally FS-first: if FS fails, DB is untouched and state is consistent.
    If DB fails after FS (extremely unlikely with SQLite CASCADE),
    orphan files remain but user can retry.
    """
    dal.require_book(db, book_id)

    delete_folder(book_id)
    dal.delete_book(db, book_id)

    # Thumb is cache — best-effort, after the critical path
    try:
        thumb.invalidate(book_id)
    except OSError:
        log.warning("Failed to remove thumb for book %d", int(book_id))


def get_book(db: sqlite3.Connection, book_id: int, user_id: int) -> BookDetailResponse:
    """Get book with files and identifiers. Raises NotFoundError if book absent."""
    book = dal.require_book_row(db, book_id, user_id)
    files = dal.get_book_files(db, book_id)
    identifiers = dal.get_book_identifiers(db, book_id)
    return BookDetailResponse(
        book=row_to_book_detail_item(cast(dict, book), has_recap=recap_service.has_recap(book_id)),
        files=cast(Any, files),
        identifiers=cast(Any, identifiers),
    )


def get_book_card_item_or_none(db: sqlite3.Connection, book_id: int, user_id: int) -> BookCardItem | None:
    """Return a BookCardItem for book_id/user_id, or None if the book is absent.

    Used by the shelves router to embed the card in the shelfMembershipChanged payload
    after a successful add — avoids a direct DAL import in the router layer.
    """
    row = dal.get_book_by_id(db, book_id, user_id)
    if row is None:
        return None
    # sqlite3.Row is dict-like but not dict; cast satisfies row_to_book_card_item's dict parameter.
    return row_to_book_card_item(cast(dict, row))


def _resolve_delete_formats(
    db: sqlite3.Connection, book_id: int, delete_formats: list[str],
) -> list[tuple[str, BookFileLookup]]:
    """Идемпотентный резолв: пропускает форматы, которых нет (с info-логом)."""
    resolved: list[tuple[str, BookFileLookup]] = []
    for fmt_code in delete_formats:
        row = dal.get_book_file(db, book_id, fmt_code)
        if row is None:
            log.info(
                "idempotent delete skipped: book=%d format=%s not present",
                int(book_id), safe_log(str(fmt_code)),
            )
            continue
        resolved.append((fmt_code, row))
    return resolved


def _resolve_metadata_refs(db: sqlite3.Connection, data: BookUpdateData) -> None:
    """Резолвит author_ids/tag_ids/series_id в БД-id'ы (in-place)."""
    if "author_ids" in data:
        data["author_ids"] = resolve_authors(db, data["author_ids"])  # pyright: ignore[reportGeneralTypeIssues, reportTypedDictNotRequiredAccess]
    if "tag_ids" in data:
        data["tag_ids"] = resolve_tags(db, data["tag_ids"])  # pyright: ignore[reportGeneralTypeIssues, reportTypedDictNotRequiredAccess]
    if "series_id" in data:
        data["series_id"] = resolve_series(db, data["series_id"])  # pyright: ignore[reportGeneralTypeIssues, reportTypedDictNotRequiredAccess]


def _update_book_response(
    db: sqlite3.Connection,
    book_id: int,
    user_id: int,
) -> BookDetailResponse:
    detail = get_book(db, book_id, user_id)
    return BookDetailResponse(
        book=detail.book,
        files=detail.files,
        identifiers=detail.identifiers,
    )


def update_book(
    db: sqlite3.Connection,
    book_id: int,
    body: UpdateBookBody,
    user_id: int = 1,
) -> None:
    """Apply full desired state to a book: metadata + files + cover commit.

    Ничего не возвращает: клиент получает {ok}, а свежий снимок детали едет
    всем в payload события bookUpdated.
    Последовательность шагов — spec 2026-04-24-book-format-staging-design.md §5.
    """
    dal.require_book(db, book_id)

    data: BookUpdateData = cast(
        BookUpdateData,
        body.model_dump(
            exclude_unset=True,
            exclude={"add_formats", "delete_formats", "commit_cover"},
        ),
    )
    # Форма шлёт полное тело: пустая строка в опциональном поле означает
    # «значения нет», как и NULL. Без нормализации "" != NULL рождает
    # фантомные changedFields (структурный снос кэшей у всех клиентов)
    # и пишет "" в БД.
    for optional_field in ("description", "language", "publisher", "pub_date"):
        if data.get(optional_field) == "":
            data[optional_field] = None  # type: ignore[literal-required]
    add_formats = body.add_formats or []
    delete_formats = body.delete_formats or []

    # Шаг 0: no-op guard.
    if not data and not add_formats and not delete_formats and not body.commit_cover:
        return

    # Шаг 1: валидация и резолвы — до любых side effects.
    current_detail = get_book(db, book_id, user_id)
    new_books = temp_books(add_formats)
    taken = taken_formats(db, book_id, new_books, freed=delete_formats)
    if taken:
        raise formats_taken_error(taken)
    new_cover = temp_cover(str(book_id)) if body.commit_cover else None
    resolved_deletes = _resolve_delete_formats(db, book_id, delete_formats)
    _resolve_metadata_refs(db, data)
    metadata_changed_fields = _metadata_changed_fields(body, data, current_detail)

    # Шаг 2: файлы, обложка и сведения.
    with change_folder(db, book_id) as folder:
        for fmt_code, row in resolved_deletes:
            folder.remove_book(fmt_code.lower())
            dal.delete_book_file(db, row["id"])
        place_books(db, folder, new_books)
        if new_cover:
            cover_service.replace_cover(db, folder, new_cover)
        # Всегда: updated_at меняется и при правке одних файлов.
        dal.update_book(db, book_id, data)

    # Шаг 3: временные файлы больше не нужны.
    forget_temp_after_commit(db, [*add_formats, str(book_id)] if new_cover else add_formats)

    changed_fields = _changed_book_fields(
        metadata_changed_fields,
        files_changed=bool(new_books or resolved_deletes),
        cover_changed=new_cover is not None,
    )
    if changed_fields:
        # Снимок нужен только событию — строится по факту публикации.
        response = _update_book_response(db, book_id, user_id)
        payload = _book_updated_payload(response, changed_fields)
        affected = _membership_affected_payload(changed_fields, current_detail, response)
        if affected:
            payload["affected"] = affected
        publish_domain_event_after_commit(
            db,
            scope=EventScope(kind="library"),
            event_type="bookUpdated",
            payload=payload,
        )


def list_books(
    db: sqlite3.Connection,
    user_id: int,
    *,
    sort: str,
    cursor: int,
    page_size: int,
    author_ids: list[int] | None,
    tag_ids: list[int] | None,
    series_ids: list[int] | None,
    language: list[str] | None,
) -> BookListResponse:
    """Paginated catalog listing with user-scoped filters."""
    filters = filters_service.build_catalog_filters(
        author_ids=author_ids,
        tag_ids=tag_ids,
        series_ids=series_ids,
        language=language,
    )
    rows = dal.get_books(
        db,
        user_id=user_id,
        sort=sort,
        cursor=cursor,
        page_size=page_size + 1,
        filters=filters,
    )
    has_more = len(rows) > page_size
    page = rows[:page_size] if has_more else rows
    books = [row_to_book_card_item(cast(dict, r)) for r in page]
    return BookListResponse(books=books, has_more=has_more)
