import asyncio
import io
import logging
import os
import sqlite3
import zipfile
from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import cast

from ..book_formats import BOOK_EXTENSIONS, file_extension, format_code, format_names
from ..dtos.books import BookCreateData, DuplicateHit, DuplicateHitItem
from ..dtos.upload import (
    CreateBookMetadataIn, CreateBookMetadataOut, UploadedFileResponse, UploadParseResponse,
)
from ..exceptions import BadInputError
from ..logging_utils import safe as safe_log
from ..series_number import format_series_number
from ..zip_utils import open_zip, safe_zip_read
from ..parsers import parse_book, ParsedMetadata
from ..enrichers import enrich_metadata, resolve_genres
from ..dal.books import (
    create_book as dal_create_book, find_duplicates_by_title, require_book_row,
)
from . import cover_service
from .book_fields import prepare_fields
from .book_file_writer import (
    forget_temp_after_commit, formats_taken_error, place_books, taken_formats, temp_books,
)
from .book_folder import change_folder
from .book_item_builder import cover_url
from .temp_files import (
    cleanup_old_uploads, delete_temp_files, new_temp_id, save_temp_book, save_temp_cover, temp_cover,
)

log = logging.getLogger("librarium.services.upload")


def _is_macos_junk(name: str) -> bool:
    """Skip macOS Archive Utility artefacts: __MACOSX/ resource-fork dir + AppleDouble ._* siblings."""
    return name.startswith("__MACOSX/") or os.path.basename(name).startswith("._")


def _extract_from_zip(content: bytes) -> tuple[bytes, str, str]:
    """Extract single book file from ZIP. Returns (content, ext, filename_hint).

    Raises BadInputError with user-facing error message on failure.
    """
    try:
        with open_zip(io.BytesIO(content)) as zf:
            book_files = [
                n for n in zf.namelist()
                if not _is_macos_junk(n) and file_extension(n) in BOOK_EXTENSIONS
            ]
            if len(book_files) == 0:
                raise BadInputError(f"ZIP не содержит книг, нужен {format_names(BOOK_EXTENSIONS)}")
            if len(book_files) > 1:
                raise BadInputError(f"ZIP содержит несколько книг: {', '.join(book_files)}")
            book_name = book_files[0]
            ext = file_extension(book_name)
            filename_hint = os.path.basename(book_name)
            extracted = safe_zip_read(zf, book_name)
    except zipfile.BadZipFile:
        raise BadInputError("Повреждённый ZIP")
    return extracted, ext, filename_hint


def _build_upload_response(
    meta: ParsedMetadata,
    temp_id: str,
    ext: str,
    temp_cover_url: str | None,
    duplicate: DuplicateHit | None,
) -> UploadParseResponse:
    """Assemble UploadParseResponse from parsed metadata and upload context."""
    return UploadParseResponse(
        temp_id=temp_id,
        format=format_code(ext),
        cover_url=temp_cover_url,
        metadata=CreateBookMetadataOut(
            title=meta.title,
            authors=", ".join(meta.authors),
            series=meta.series or "",
            series_number=format_series_number(meta.series_number),
            description=meta.description or "",
            language=meta.language or "",
            tags=", ".join(meta.genres),
            publisher=meta.publisher or "",
            pub_date=meta.pub_date or "",
            isbn=meta.isbn or "",
        ),
        duplicate=_duplicate_item(duplicate) if duplicate else None,
    )


def _duplicate_item(row: DuplicateHit) -> DuplicateHitItem:
    return DuplicateHitItem(
        id=row["id"],
        title=row["title"],
        authors=row["authors"],
        cover_url=cover_url(row),
    )


@contextmanager
def _temp_files_removed_on_failure(temp_id: str) -> Generator[None]:
    try:
        yield
    except Exception:
        try:
            delete_temp_files(temp_id)
        except OSError as e:
            log.warning("Failed to remove temp files %s: %s", str(temp_id), safe_log(e))
        raise


@dataclass(frozen=True)
class _ReceivedBook:
    temp_id: str
    ext: str
    filename: str
    """Имя самой книги, а не архива с ней."""
    path: str
    meta: ParsedMetadata
    """Только то, что записано в файле."""


async def _receive_book(content: bytes, filename: str) -> _ReceivedBook:
    """Присланная книга, вынутая из ZIP, проверенная на целость и записанная во временные файлы."""
    # Self-healing orphan GC: снести старые temp'ы до того как положим свои.
    cleanup_old_uploads()
    ext = file_extension(filename)
    temp_id = new_temp_id()
    with _temp_files_removed_on_failure(temp_id):
        if ext == "zip":
            content, ext, filename = await asyncio.to_thread(_extract_from_zip, content)
        path = await asyncio.to_thread(save_temp_book, temp_id, ext, content)
        meta = await asyncio.to_thread(parse_book, path, ext)
    return _ReceivedBook(temp_id, ext, filename, path, meta)


async def upload_book_file(content: bytes, filename: str) -> UploadedFileResponse:
    """Файл для книги, сведения о которой уже есть."""
    book = await _receive_book(content, filename)
    return UploadedFileResponse(temp_id=book.temp_id, format=format_code(book.ext))


async def upload_and_parse(db: sqlite3.Connection, content: bytes, filename: str) -> UploadParseResponse:
    """Файл новой книги: сведения о ней, обложка и похожая книга из библиотеки."""
    book = await _receive_book(content, filename)
    with _temp_files_removed_on_failure(book.temp_id):
        meta = await asyncio.to_thread(enrich_metadata, book.meta, book.ext, book.filename, book.path)
        meta.genres = resolve_genres(db, meta.genres)

        temp_cover_url = None
        if meta.cover is not None:
            await asyncio.to_thread(save_temp_cover, book.temp_id, meta.cover)
            temp_cover_url = cover_service.temp_cover_url(book.temp_id)
        duplicate = _check_duplicate(db, meta.title, meta.authors)
        return _build_upload_response(meta, book.temp_id, book.ext, temp_cover_url, duplicate)


def create_book(
    db: sqlite3.Connection, temp_ids: list[str], cover_temp_id: str | None, metadata: CreateBookMetadataIn,
) -> int:
    """Create book from uploaded temp files: все файлы, обложка и сведения или ничего."""
    fields = prepare_fields(db, {
        "title": metadata.title,
        "description": metadata.description,
        "language": metadata.language,
        "publisher": metadata.publisher,
        "pub_date": metadata.pub_date,
        "isbn": metadata.isbn,
        "series_id": metadata.series,
        "series_number": metadata.series_number,
        "author_ids": metadata.authors,
        "tag_ids": metadata.tags,
    })
    books = temp_books(temp_ids)
    cover = temp_cover(cover_temp_id) if cover_temp_id else None
    book_id = dal_create_book(db, cast(BookCreateData, fields))

    with change_folder(db, book_id) as folder:
        place_books(db, folder, books)
        if cover:
            cover_service.put_cover(db, folder, cover)

    forget_temp_after_commit(db, temp_ids, cover_temp_id)
    return book_id


@dataclass(frozen=True)
class AddedFormats:
    added: list[str]
    skipped: list[str]
    """Форматы, которые у книги уже были."""
    cover_added: bool


def add_formats(
    db: sqlite3.Connection, book_id: int, temp_ids: list[str], cover_temp_id: str | None,
) -> AddedFormats:
    """Добавить книге файлы форматов, которых у неё нет; обложка `cover_temp_id` достаётся только книге без обложки."""
    has_cover = bool(require_book_row(db, book_id)["cover_path"])
    books = temp_books(temp_ids)
    skipped = taken_formats(db, book_id, books)
    new_books = [book for book in books if book.format not in skipped]
    if not new_books:
        raise formats_taken_error(skipped, can_be_deleted=False)

    cover = temp_cover(cover_temp_id) if cover_temp_id and not has_cover else None
    with change_folder(db, book_id) as folder:
        place_books(db, folder, new_books)
        if cover:
            cover_service.put_cover(db, folder, cover)

    forget_temp_after_commit(db, temp_ids, cover_temp_id)
    return AddedFormats([book.format for book in new_books], skipped, cover_added=cover is not None)


def _check_duplicate(db: sqlite3.Connection, title: str, authors: list[str]) -> DuplicateHit | None:
    if not title:
        return None
    rows = find_duplicates_by_title(db, title)
    for r in rows:
        if not authors:
            if r["title"].lower() == title.lower():
                return r
            continue
        r_author_names = [a.name.lower() for a in r["authors"]]
        if any(a.lower() in name for a in authors for name in r_author_names):
            return r
    return None
