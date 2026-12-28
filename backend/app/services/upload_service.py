import asyncio
import logging
import os
import sqlite3
import uuid
import zipfile
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path

from ..config import LIBRARY_DIR, UPLOADS_DIR
from ..database import add_after_commit_hook
from ..dtos.books import BookCreateData, DuplicateHit, DuplicateHitItem
from ..dtos.upload import CreateBookMetadataIn, CreateBookMetadataOut, UploadParseResponse
from ..exceptions import BadInputError, ConflictError, NotFoundError
from ..fs_utils import copy_with_rollback
from ..logging_utils import safe as safe_log
from ..zip_utils import safe_zip_read
from ..parsers import parse_book, ParsedMetadata
from ..enrichers import enrich_metadata, resolve_genres
from ..dal.books import (
    create_book as dal_create_book, add_book_identifier, book_exists,
    find_duplicates_by_title, get_book_files,
)
from . import cover_service
from .book_file_writer import prepare_book_format_path, register_and_linearize
from .book_item_builder import cover_url
from .entity_resolver import resolve_authors, resolve_tags, resolve_series
from .temp_cleanup import (
    cleanup_old_uploads, cleanup_temp_session, find_temp_covers, find_temp_file,
)

log = logging.getLogger("librarium.services.upload")

BOOK_EXTENSIONS = {"fb2", "epub", "pdf"}


def _temp_book_path(temp_id: str, ext: str) -> str:
    return str(UPLOADS_DIR / f"{temp_id}.{ext}")


def _temp_cover_path(temp_id: str, cover_ext: str) -> str:
    return str(UPLOADS_DIR / f"{temp_id}-cover.{cover_ext}")


def _is_macos_junk(name: str) -> bool:
    """Skip macOS Archive Utility artefacts: __MACOSX/ resource-fork dir + AppleDouble ._* siblings."""
    return name.startswith("__MACOSX/") or os.path.basename(name).startswith("._")


def _extract_from_zip(content: bytes, temp_id: str) -> tuple[bytes, str, str]:
    """Extract single book file from ZIP. Returns (content, ext, filename_hint).

    Raises ValueError with user-facing error message on failure.
    """
    zip_path = str(UPLOADS_DIR / f"{temp_id}.zip")
    with open(zip_path, "wb") as f:
        f.write(content)
    try:
        with zipfile.ZipFile(zip_path) as zf:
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
    finally:
        if os.path.exists(zip_path):
            os.remove(zip_path)
    return extracted, ext, filename_hint


async def _save_temp_book(content: bytes, temp_id: str, ext: str, temp_artifacts: list[str]) -> str:
    """Write book bytes to a temp file and register it in artifacts. Returns book_path."""
    book_path = _temp_book_path(temp_id, ext)
    await asyncio.to_thread(Path(book_path).write_bytes, content)
    temp_artifacts.append(book_path)
    return book_path


async def _save_cover_if_present(
    meta: ParsedMetadata, temp_id: str, temp_artifacts: list[str]
) -> str | None:
    """Write cover bytes to a temp file if present. Returns cover URL or None."""
    if not (meta.cover_data and meta.cover_ext):
        return None
    cover_path = _temp_cover_path(temp_id, meta.cover_ext)
    await asyncio.to_thread(Path(cover_path).write_bytes, meta.cover_data)
    temp_artifacts.append(cover_path)
    return cover_service.temp_cover_url(temp_id)


def _cleanup_temp_artifacts(temp_artifacts: list[str]) -> None:
    """Remove temp files created during this upload attempt."""
    for path in temp_artifacts:
        try:
            if os.path.exists(path):
                os.remove(path)
        except OSError as e:
            log.warning(
                "Failed to remove temp artifact %s: %s",
                safe_log(str(path)), safe_log(e),
            )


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
        cover_url=cover_url(row["id"], row["updated_at"]) if cover_service.has_cover(row["id"]) else None,
    )


async def upload_and_parse(db: sqlite3.Connection, content: bytes, filename: str) -> UploadParseResponse:
    """Upload temp book file, parse metadata, check duplicates.

    Returns UploadParseResponse ready for JSON serialization.
    Rollback: cleans up temp artifacts created by this call on failure.
    """
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    temp_id = str(uuid.uuid4())[:8]
    filename_hint = filename
    temp_artifacts: list[str] = []

    # Self-healing orphan GC: снести старые temp'ы до того как положим свои.
    cleanup_old_uploads()

    try:
        # ZIP extraction (sync helper uses open()+zipfile — run off event loop)
        if ext == "zip":
            content, ext, filename_hint = await asyncio.to_thread(_extract_from_zip, content, temp_id)

        book_path = await _save_temp_book(content, temp_id, ext, temp_artifacts)

        # Parse + enrich (in thread pool to avoid blocking event loop)
        meta = await asyncio.to_thread(parse_book, book_path, ext)
        meta = await asyncio.to_thread(enrich_metadata, meta, ext, filename_hint, book_path)
        meta.genres = resolve_genres(db, meta.genres)

        temp_cover_url = await _save_cover_if_present(meta, temp_id, temp_artifacts)
        duplicate = _check_duplicate(db, meta.title, meta.authors)
        response = _build_upload_response(meta, temp_id, ext, temp_cover_url, duplicate)

    except BadInputError:
        # Domain validation error from _extract_from_zip — middleware → 400.
        raise
    except Exception:
        _cleanup_temp_artifacts(temp_artifacts)
        raise

    return response


def _kept(temp_file: str | None) -> str:
    if not temp_file:
        raise BadInputError("Файл больше не хранится на сервере, загрузите книгу заново")
    return temp_file


def _temp_books(temp_ids: list[str]) -> list[str]:
    return [_kept(find_temp_file(temp_id)) for temp_id in temp_ids]


def _temp_cover(temp_id: str) -> str:
    return _kept(next(iter(find_temp_covers(temp_id)), None))


def _format_of(temp_file: str) -> str:
    return temp_file.rsplit(".", 1)[-1].upper()


def _place_files(
    db: sqlite3.Connection, book_id: int, temp_files: list[str], temp_cover: str | None, stack: ExitStack,
) -> None:
    """Скопировать файлы и обложку в книгу; откат копий — на `stack`. Временные файлы нужны для повтора."""
    for temp_file in temp_files:
        fmt = _format_of(temp_file)
        dst = prepare_book_format_path(db, book_id, fmt, fmt.lower())
        stack.enter_context(copy_with_rollback(str(UPLOADS_DIR / temp_file), dst))
        register_and_linearize(db, book_id, dst, fmt.lower())
    if temp_cover:
        stack.enter_context(cover_service.first_cover(db, book_id, temp_cover))


def _forget_temp_after_commit(db: sqlite3.Connection, temp_ids: list[str]) -> None:
    def forget() -> None:
        for temp_id in temp_ids:
            cleanup_temp_session(temp_id)

    if not add_after_commit_hook(db, forget):
        forget()


def create_book(
    db: sqlite3.Connection, temp_ids: list[str], cover_temp_id: str | None, metadata: CreateBookMetadataIn,
) -> int:
    """Create book from uploaded temp files: все файлы, обложка и сведения или ничего.

    Returns book_id.
    """
    title = metadata.title.strip()
    if not title:
        raise BadInputError("У книги нет названия")

    temp_files = _temp_books(temp_ids)
    temp_cover = _temp_cover(cover_temp_id) if cover_temp_id else None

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

    book_dir = LIBRARY_DIR / str(book_id)
    try:
        with ExitStack() as stack:
            _place_files(db, book_id, temp_files, temp_cover, stack)
            if metadata.isbn:
                add_book_identifier(db, book_id, "isbn", metadata.isbn)
    except Exception:
        # ExitStack rolled back the copies → book_dir is empty. Remove it, otherwise
        # library/ accumulates orphan dirs from failed create_book attempts: DAL
        # rollback releases the book_id for the next create, but the empty dir
        # stays around forever.
        if book_dir.is_dir() and not any(book_dir.iterdir()):
            book_dir.rmdir()
        raise

    _forget_temp_after_commit(db, temp_ids)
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
    if not book_exists(db, book_id):
        raise NotFoundError("Этой книги больше нет в библиотеке")
    temp_files = _temp_books(temp_ids)
    existing = {f["format"] for f in get_book_files(db, book_id)}
    new_files = [f for f in temp_files if _format_of(f) not in existing]
    skipped = [_format_of(f) for f in temp_files if _format_of(f) in existing]
    if not new_files:
        label = "Формат" if len(skipped) == 1 else "Форматы"
        raise ConflictError(f"{label} {', '.join(skipped)} уже есть")

    temp_cover = _temp_cover(cover_temp_id) if cover_temp_id and not cover_service.has_cover(book_id) else None
    with ExitStack() as stack:
        _place_files(db, book_id, new_files, temp_cover, stack)

    _forget_temp_after_commit(db, temp_ids)
    return AddedFormats([_format_of(f) for f in new_files], skipped, cover_added=temp_cover is not None)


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
