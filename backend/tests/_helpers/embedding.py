"""Встраивание обложки в файл на месте: программа пишет результат рядом, тестам удобнее один файл."""
from pathlib import Path

from app import cover_embedder


def _in_place(embed, book: Path, cover: bytes) -> None:
    target = book.with_name(f"{book.name}.new")
    embed(str(book), cover, str(target))
    target.replace(book)


def embed_cover_fb2(book: Path, cover: bytes) -> None:
    _in_place(cover_embedder.embed_cover_fb2, book, cover)


def embed_cover_epub(book: Path, cover: bytes) -> None:
    _in_place(cover_embedder.embed_cover_epub, book, cover)
