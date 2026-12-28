"""Какая картинка файла — обложка: одно правило на форматы.

Перенос из ReaderEngine: PoemMarkup/BookCover.swift (`choose`), HeadingMarkup.swift (`walk`),
VisibleMarkup.swift (`isBlank`).
"""
import html
import logging
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from typing import Protocol, TypeVar

from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree

from ..logging_utils import safe as safe_log

log = logging.getLogger("librarium.covers.rule")

Found = TypeVar("Found")

_ZERO_WIDTH = frozenset("\u200b\u200c\u200d\u2060\ufeff")


class CoverSource(Protocol):
    """Ответы книги своего формата на вопросы правила."""

    def named_pictures(self) -> Iterable[str]:
        """Адреса картинок, которые книга назвала обложкой, по порядку."""
        ...

    def text_parts(self) -> Iterable[etree._Element]:
        """Тело книги или её страницы в порядке чтения."""
        ...

    def address(self, picture: etree._Element) -> str: ...
    def has_picture(self, address: str) -> bool: ...
    def is_heading(self, element: etree._Element) -> bool: ...
    def is_picture(self, element: etree._Element) -> bool: ...
    def is_ruler(self, element: etree._Element) -> bool: ...
    def is_hidden(self, element: etree._Element) -> bool: ...


@dataclass(frozen=True)
class Choice:
    address: str
    named: bool
    """Книга сама назвала картинку обложкой; иначе это картинка из начала текста."""


def found_or_none(search: Callable[[], Found | None]) -> Found | None:
    """Поиск обложки сорвался — книга считается книгой без обложки."""
    try:
        return search()
    except Exception as e:
        log.warning("Cannot find book cover: %s", safe_log(e))
        return None


def choose(source: CoverSource) -> Choice | None:
    for address in source.named_pictures():
        if source.has_picture(address):
            return Choice(address, named=True)
    picture = _leading_picture(source)
    if picture is None:
        return None
    address = source.address(picture)
    return Choice(address, named=False) if source.has_picture(address) else None


def local_name(element: etree._Element) -> str:
    return element.tag.rsplit("}", 1)[-1].lower()


def attribute(element: etree._Element, name: str) -> str:
    """Первое непустое значение атрибута с этим именем в любом пространстве имён."""
    for key, value in element.attrib.items():
        if value and key.rsplit("}", 1)[-1].rsplit(":", 1)[-1] == name:
            return value
    return ""


def _leading_picture(source: CoverSource) -> etree._Element | None:
    """Картинка в самом начале текста: до неё только заголовки и пустое."""
    for part in source.text_parts():
        found = _first_visible(part, source)
        if found is not None:
            return found if not isinstance(found, str) and source.is_picture(found) else None
    return None


def _first_visible(parent: etree._Element, source: CoverSource) -> etree._Element | str | None:
    """Первое, что видно после заголовков: текст, картинка или линейка."""
    for child in _children(parent):
        if _is_blank(child, source):
            continue
        if isinstance(child, str):
            return child
        if source.is_heading(child):
            continue
        if source.is_picture(child) or source.is_ruler(child):
            return child
        found = _first_visible(child, source)
        if found is not None:
            return found
    return None


def _children(element: etree._Element) -> Iterator[etree._Element | str]:
    if element.text:
        yield element.text
    for child in element:
        if isinstance(child.tag, str):
            yield child
        elif child.tag is etree.Entity:
            yield html.unescape(child.text)
        if child.tail:
            yield child.tail


def _is_blank(node: etree._Element | str, source: CoverSource) -> bool:
    if isinstance(node, str):
        return all(char.isspace() or char in _ZERO_WIDTH for char in node)
    if source.is_hidden(node):
        return True
    if source.is_picture(node) or source.is_ruler(node):
        return False
    return all(_is_blank(child, source) for child in _children(node))
