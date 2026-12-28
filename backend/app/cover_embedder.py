from collections.abc import Callable

from .covers import epub, fb2

EMBEDDERS: dict[str, Callable[[str, bytes, str], None]] = {"fb2": fb2.embed_cover, "epub": epub.embed_cover}
"""Форматы, внутрь которых встраивается обложка: исходный файл, картинка JPEG, куда записать результат."""
