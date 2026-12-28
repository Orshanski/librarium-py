"""Загруженные файлы — в книгу: общее для новой книги, добавления форматов и правки.

Порядок у всех один: `temp_books` находит файлы, `place_books` копирует их, `forget_temp_after_commit`
удаляет временные, когда книга записана.
"""
import os
import sqlite3
from collections.abc import Iterable
from contextlib import ExitStack
from dataclasses import dataclass

from ..config import LIBRARY_DIR, UPLOADS_DIR, db_path_for
from ..dal import books as dal
from ..database import add_after_commit_hook
from ..exceptions import BadInputError, ConflictError, NotFoundError
from ..fs_utils import assert_within, copy_with_rollback
from ..pdf_linearize import linearize_pdf_in_place
from .temp_cleanup import cleanup_temp_session, find_temp_file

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


@dataclass(frozen=True)
class TempBook:
    """Загруженный файл книги, ещё не попавший в неё."""
    path: str
    ext: str

    @property
    def format(self) -> str:
        return self.ext.upper()


def require_stored(temp_file: str | None) -> str:
    if temp_file is None:
        raise BadInputError("Файл больше не хранится на сервере, загрузите его заново")
    return temp_file


def temp_books(temp_ids: list[str]) -> list[TempBook]:
    """Загруженные файлы по их номерам; в одну книгу — не больше одного файла каждого формата."""
    if len(set(temp_ids)) != len(temp_ids):
        raise ConflictError("Один и тот же файл выбран несколько раз")
    books: list[TempBook] = []
    for temp_id in temp_ids:
        name = require_stored(find_temp_file(temp_id))
        books.append(TempBook(assert_within(UPLOADS_DIR, UPLOADS_DIR / name), name.rsplit(".", 1)[-1].lower()))
    formats = [book.format for book in books]
    repeated = next((fmt for fmt in formats if formats.count(fmt) > 1), None)
    if repeated:
        raise ConflictError(f"Выбрано несколько файлов формата {repeated}, а в книге может быть только один")
    return books


def require_book(db: sqlite3.Connection, book_id: int) -> None:
    if not dal.book_exists(db, book_id):
        raise NotFoundError("Этой книги больше нет в библиотеке")


def taken_formats(
    db: sqlite3.Connection, book_id: int, books: list[TempBook], freed: Iterable[str] = (),
) -> list[str]:
    """Форматы файлов `books`, которые у книги уже есть; `freed` — форматы, которые из неё удаляются."""
    taken = {file["format"] for file in dal.get_book_files(db, book_id)} - set(freed)
    return [book.format for book in books if book.format in taken]


def formats_taken_error(formats: list[str]) -> ConflictError:
    label = "Формат" if len(formats) == 1 else "Форматы"
    return ConflictError(f"{label} {', '.join(formats)} уже есть")


def place_books(db: sqlite3.Connection, book_id: int, books: list[TempBook], stack: ExitStack) -> None:
    """Скопировать файлы в книгу; откат копий — на `stack`. Временные файлы остаются: они нужны для повтора."""
    for book in books:
        dst = assert_within(LIBRARY_DIR, book_dir_and_dst(book_id, book.ext)[1])
        stack.enter_context(copy_with_rollback(book.path, dst))
        register_and_linearize(db, book_id, dst, book.ext)


def forget_temp_after_commit(db: sqlite3.Connection, temp_ids: list[str]) -> None:
    def forget() -> None:
        for temp_id in temp_ids:
            cleanup_temp_session(temp_id)

    if not add_after_commit_hook(db, forget):
        forget()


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
