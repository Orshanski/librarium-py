"""Book file download — resolve path with traversal guard."""
import sqlite3
from dataclasses import dataclass

from ..book_formats import format_code, format_extension
from ..dal import books as dal
from ..exceptions import NotFoundError
from .book_folder import stored_path

_MEDIA_TYPES = {
    "FB2": "application/x-fictionbook+xml",
    "EPUB": "application/epub+zip",
    "PDF": "application/pdf",
}


def media_type_for(fmt: str) -> str:
    """Медиатип файла книги по коду формата."""
    return _MEDIA_TYPES.get(format_code(fmt), "application/octet-stream")


@dataclass
class DownloadTarget:
    path: str
    filename: str
    media_type: str


def resolve_download(db: sqlite3.Connection, book_id: int, fmt: str) -> DownloadTarget:
    """Resolve file path for book download.

    Использует `file_path` из `book_files` DAL row как source-of-truth — DB
    знает настоящий путь. Раньше сервис перестраивал путь по convention
    `LIBRARY_DIR/book_id/book.ext`, что даёт 404, если file_path в DB хоть
    чуть-чуть расходится с конвенцией.

    Args:
        fmt: Format code (case-insensitive, e.g. "epub", "fb2", "pdf").
            Must match a format recorded in the book_files table.

    Raises:
        NotFoundError: if the book, format, or file is missing, or if the
        resolved path escapes LIBRARY_DIR (traversal guard).
    """
    book = dal.require_book_row(db, book_id)

    files = dal.get_book_files(db, book_id)
    target = next((f for f in files if format_code(f["format"]) == format_code(fmt)), None)
    if not target:
        raise NotFoundError("У книги нет файла этого формата")

    path = stored_path(target["file_path"])
    if path is None:
        raise NotFoundError("Файл книги не найден")

    return DownloadTarget(
        path=path,
        filename=f"{book['title']}.{format_extension(fmt)}",
        media_type=media_type_for(fmt),
    )
