"""Форматы файлов книги, которые принимает библиотека."""
import os

BOOK_EXTENSIONS = ("fb2", "epub", "pdf")
UPLOAD_EXTENSIONS = (*BOOK_EXTENSIONS, "zip")
"""Что можно загрузить: сама книга или архив с ней."""


def file_extension(filename: str) -> str:
    """Расширение без точки; на страницах то же отвечает `utils/upload-formats.ts`."""
    return os.path.splitext(filename)[1][1:].lower()


def format_code(extension: str) -> str:
    """Как формат называется в базе и на экране: «fb2» — «FB2»; на страницах то же отвечает `utils/upload-formats.ts`."""
    return extension.upper()


def format_extension(code: str) -> str:
    """Расширение файла по коду формата: «FB2» — «fb2»."""
    return code.lower()


def format_names(extensions: tuple[str, ...]) -> str:
    """«FB2, EPUB, PDF или ZIP»; на страницах то же пишет `utils/upload-formats.ts`."""
    *names, last = map(format_code, extensions)
    return f"{', '.join(names)} или {last}"
