import asyncio
import io
import logging
import os
import sqlite3
import uuid
import zipfile
from dataclasses import dataclass

from ..book_formats import BOOK_EXTENSIONS
from ..dtos.books import BookCreateData, DuplicateHit, DuplicateHitItem
from ..dtos.upload import CreateBookMetadataIn, CreateBookMetadataOut, UploadParseResponse
from ..exceptions import BadInputError
from ..logging_utils import safe as safe_log
from ..zip_utils import open_zip, safe_zip_read
from ..parsers import parse_book, ParsedMetadata
from ..enrichers import enrich_metadata, resolve_genres
from ..dal.books import (
    create_book as dal_create_book, add_book_identifier, find_duplicates_by_title, require_book_row,
)
from . import cover_service
from .book_file_writer import (
    forget_temp_after_commit, formats_taken_error, place_books, taken_formats, temp_books,
)
from .book_folder import change_folder
from .book_item_builder import cover_url
from .entity_resolver import resolve_authors, resolve_tags, resolve_series
from .temp_cleanup import cleanup_old_uploads, delete_temp_files, save_temp_book, save_temp_cover, temp_cover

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
                if not _is_macos_junk(n) and n.rsplit(".", 1)[-1].lower() in BOOK_EXTENSIONS
            ]
            if len(book_files) == 0:
                raise BadInputError("ZIP не содержит книг (fb2/epub/pdf)")
            if len(book_files) > 1:
                raise BadInputError(f"ZIP содержит несколько книг: {', '.join(book_files)}")
            book_name = book_files[0]
            ext = book_name.rsplit(".", 1)[-1].lower()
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
    if meta.series_number:
        series_number_str = str(meta.series_number).rstrip("0").rstrip(".")
    else:
        series_number_str = ""
    return UploadParseResponse(
        temp_id=temp_id,
        format=ext.upper(),
        cover_url=temp_cover_url,
        metadata=CreateBookMetadataOut(
            title=meta.title,
            authors=", ".join(meta.authors),
            series=meta.series or "",
            series_number=series_number_str,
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
        cover_url=cover_url(row["id"], row["updated_at"]) if row["cover_path"] else None,
    )


async def upload_and_parse(db: sqlite3.Connection, content: bytes, filename: str) -> UploadParseResponse:
    """Upload temp book file, parse metadata, check duplicates.

    Returns UploadParseResponse ready for JSON serialization.
    Rollback: cleans up temp artifacts created by this call on failure.
    """
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    temp_id = str(uuid.uuid4())[:8]
    filename_hint = filename

    # Self-healing orphan GC: снести старые temp'ы до того как положим свои.
    cleanup_old_uploads()

    try:
        if ext == "zip":
            content, ext, filename_hint = await asyncio.to_thread(_extract_from_zip, content)

        book_path = await asyncio.to_thread(save_temp_book, temp_id, ext, content)

        # Parse + enrich (in thread pool to avoid blocking event loop)
        meta = await asyncio.to_thread(parse_book, book_path, ext)
        meta = await asyncio.to_thread(enrich_metadata, meta, ext, filename_hint, book_path)
        meta.genres = resolve_genres(db, meta.genres)

        temp_cover_url = None
        if meta.cover is not None:
            await asyncio.to_thread(save_temp_cover, temp_id, meta.cover)
            temp_cover_url = cover_service.temp_cover_url(temp_id)
        duplicate = _check_duplicate(db, meta.title, meta.authors)
        response = _build_upload_response(meta, temp_id, ext, temp_cover_url, duplicate)

    except Exception:
        try:
            delete_temp_files(temp_id)
        except OSError as e:
            log.warning("Failed to remove temp files %s: %s", str(temp_id), safe_log(e))
        raise

    return response


def create_book(
    db: sqlite3.Connection, temp_ids: list[str], cover_temp_id: str | None, metadata: CreateBookMetadataIn,
) -> int:
    """Create book from uploaded temp files: все файлы, обложка и сведения или ничего."""
    title = metadata.title.strip()
    if not title:
        raise BadInputError("У книги нет названия")

    books = temp_books(temp_ids)
    cover = temp_cover(cover_temp_id) if cover_temp_id else None

    series_number = None
    if metadata.series_number:
        try:
            series_number = float(metadata.series_number)
        except ValueError:
            pass

    author_ids = resolve_authors(db, metadata.authors)
    series_id = resolve_series(db, metadata.series)
    tag_ids = resolve_tags(db, metadata.tags)

    create_data: BookCreateData = {
        "title": title,
        "description": metadata.description or None,
        "language": metadata.language or None,
        "publisher": metadata.publisher or None,
        "pub_date": metadata.pub_date or None,
        "series_id": series_id,
        "series_number": series_number,
        "author_ids": author_ids,
        "tag_ids": tag_ids,
    }
    book_id = dal_create_book(db, create_data)

    with change_folder(db, book_id) as folder:
        place_books(db, folder, books)
        if cover:
            cover_service.put_cover(db, folder, cover)
        if metadata.isbn:
            add_book_identifier(db, book_id, "isbn", metadata.isbn)

    forget_temp_after_commit(db, temp_ids)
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
        raise formats_taken_error(skipped)

    cover = temp_cover(cover_temp_id) if cover_temp_id and not has_cover else None
    with change_folder(db, book_id) as folder:
        place_books(db, folder, new_books)
        if cover:
            cover_service.put_cover(db, folder, cover)

    forget_temp_after_commit(db, temp_ids)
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
