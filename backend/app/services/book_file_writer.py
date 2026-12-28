"""Загруженные файлы — в книгу: общее для новой книги, добавления форматов и правки.

Порядок у всех один: `temp_books` находит файлы, `place_books` копирует их, `forget_temp_after_commit`
удаляет временные, когда книга записана.
"""
import shutil
import sqlite3
from collections.abc import Iterable

from ..dal import books as dal
from ..database import add_after_commit_hook
from ..exceptions import ConflictError
from ..pdf_linearize import linearize_pdf_in_place
from .book_folder import FolderChange
from .temp_files import TempBook, delete_temp_files, temp_book


def temp_books(temp_ids: list[str]) -> list[TempBook]:
    """Загруженные файлы по их номерам; в одну книгу — не больше одного файла каждого формата."""
    if len(set(temp_ids)) != len(temp_ids):
        raise ConflictError("Один и тот же файл выбран несколько раз")
    books = [temp_book(temp_id) for temp_id in temp_ids]
    formats = [book.format for book in books]
    repeated = next((fmt for fmt in formats if formats.count(fmt) > 1), None)
    if repeated:
        raise ConflictError(f"Выбрано несколько файлов формата {repeated}, а в книге может быть только один")
    return books


def taken_formats(
    db: sqlite3.Connection, book_id: int, books: list[TempBook], freed: Iterable[str] = (),
) -> list[str]:
    """Форматы файлов `books`, которые у книги уже есть; `freed` — форматы, которые из неё удаляются."""
    taken = {file["format"] for file in dal.get_book_files(db, book_id)} - set(freed)
    return [book.format for book in books if book.format in taken]


def formats_taken_error(formats: list[str], *, can_be_deleted: bool) -> ConflictError:
    """`can_be_deleted` — человек может удалить старый файл там, где добавляет новый.

    Тот же текст для одного формата показывает `components/book-edit-form.tsx`.
    """
    one = len(formats) == 1
    text = f"{'Формат' if one else 'Форматы'} {', '.join(formats)} уже есть"
    if can_be_deleted:
        text += f". Удалите {'старый перед загрузкой нового' if one else 'старые перед загрузкой новых'}"
    return ConflictError(text)


def place_books(db: sqlite3.Connection, folder: FolderChange, books: list[TempBook]) -> None:
    """Скопировать файлы в книгу. Временные остаются: они нужны для повтора."""
    for book in books:
        def write(target: str, source: TempBook = book) -> None:
            shutil.copyfile(source.path, target)
            if source.ext == "pdf":
                linearize_pdf_in_place(target)

        stored = folder.put_book(book.ext, write)
        dal.add_book_file(db, folder.book_id, book.format, stored.db_path, stored.size)


def forget_temp_after_commit(db: sqlite3.Connection, temp_ids: list[str], cover_temp_id: str | None) -> None:
    def forget() -> None:
        for temp_id in (*temp_ids, cover_temp_id):
            if temp_id:
                delete_temp_files(temp_id)

    if not add_after_commit_hook(db, forget):
        forget()
