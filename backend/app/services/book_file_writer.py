"""Helpers для записи формата книги в library-каталог.

Используется тремя call sites:
- book_service.update_book шаг 3 (file via shutil.copyfile из UPLOADS_DIR)
- upload_service.add_formats (файлы из temp)
- upload_service.create_book (новая книга из temp + опционально cover)

Функции оставлены узкими: guards + path build, либо linearize + DAL. Rollback
FS-операций — ответственность caller'а (через fs_utils context managers или
ручной copied_dsts-cleanup в book_service.update_book).
"""
import os
import sqlite3

from ..config import LIBRARY_DIR, db_path_for
from ..dal import books as dal
from ..exceptions import BadInputError, ConflictError, NotFoundError
from ..pdf_linearize import linearize_pdf_in_place

# Финальная защита от path-traversal: ext попадает в os.path.join() и любая
# не-whitelisted строка (`../`, `/`, символы-разделители) даст путь за пределы
# book_dir. Whitelist строго ограничен поддерживаемыми форматами книг.
# Дублирует upload_service.BOOK_EXTENSIONS — кросс-импорт создаёт цикл.
_ALLOWED_EXTS = {"fb2", "epub", "pdf"}


def _safe_ext(ext: str) -> str:
    ext_lc = (ext or "").lower()
    if ext_lc not in _ALLOWED_EXTS:
        raise BadInputError(f"Unsupported book extension: {ext!r}")
    return ext_lc


def book_dir_and_dst(book_id: int, ext: str) -> tuple[str, str]:
    """Построить путь к book_dir + dst-файлу `book.{ext}`. Создать book_dir.

    Возвращает `(book_dir, dst)`. Каталог может существовать — `exist_ok=True`.
    """
    ext_lc = _safe_ext(ext)
    book_dir = str(LIBRARY_DIR / str(book_id))
    os.makedirs(book_dir, exist_ok=True)
    dst = os.path.join(book_dir, f"book.{ext_lc}")
    return book_dir, dst


def prepare_book_format_path(
    db: sqlite3.Connection, book_id: int, fmt: str, ext: str
) -> str:
    """Проверить существование книги и уникальность формата, создать каталог,
    вернуть dst-путь.

    Raises:
        NotFoundError: если книга не существует.
        ConflictError: если формат уже зарегистрирован у этой книги.
    """
    if not dal.book_exists(db, book_id):
        raise NotFoundError("Book not found")
    if dal.book_file_exists(db, book_id, fmt):
        raise ConflictError(f"Формат {fmt} уже есть")
    _, dst = book_dir_and_dst(book_id, ext)
    return dst


def register_and_linearize(
    db: sqlite3.Connection, book_id: int, dst: str, ext: str
) -> int:
    """Linearize если PDF, зарегистрировать в DAL, вернуть размер.

    Size измеряется ПОСЛЕ linearize — linearize_pdf_in_place меняет размер PDF,
    caller'у нужно актуальное значение. `os.path.getsize` делается всегда,
    даже для non-PDF — caller получает size из единого источника и не
    дублирует `len(content)` или `os.stat` на своей стороне.

    Без FS rollback: caller управляет откатом через fs_utils.move_with_rollback
    или write_with_rollback — при DAL-failure rollback сработает автоматически.
    """
    if ext == "pdf":
        linearize_pdf_in_place(dst)
    file_size = os.path.getsize(dst)
    dal.add_book_file(db, book_id, ext.upper(), db_path_for(book_id, f"book.{ext}"), file_size)
    return file_size
