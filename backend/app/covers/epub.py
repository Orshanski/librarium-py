"""Обложка книги EPUB: ответы правилу обложки (`covers.rule`) и замена её в файле.

Перенос из ReaderEngine: EPUB/EPUBCoverPicture.swift, EPUBReadingPages.swift.
"""
from collections.abc import Iterator
from urllib.parse import quote

from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree

from .epub_package import EpubPackage, ManifestItem, epub_types, open_epub, resolve
from .picture import SVG_MEDIA_TYPE, CoverPicture, read_cover
from .rule import Choice, attribute, choose, found_or_none, local_name

_HEADINGS = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})
_IMAGES = frozenset({"img", "image"})
_NOT_SHOWN = frozenset({"script", "style", "template"})
_AROUND_IMAGE = frozenset({"g", "title", "desc", "metadata"})


def embed_cover(source: str, jpeg: bytes, target: str) -> None:
    """Книга `source` с новой обложкой — в `target`. Картинка из начала текста остаётся в тексте."""
    with open_epub(source) as package:
        choice = EpubCover(package).choice
        package.write_with_cover(jpeg, choice.address if choice is not None and choice.named else None, target)


class EpubCover:
    """Обложка книги EPUB: выбор по правилу и сама картинка."""

    def __init__(self, package: EpubPackage) -> None:
        self._package = package
        self._bodies: dict[str, etree._Element | None] = {}
        self._page_paths: dict[etree._Element, str] = {}
        self._drawings: dict[str, etree._Element] = {}
        self.choice: Choice | None = found_or_none(lambda: choose(self))

    def find(self) -> CoverPicture | None:
        choice = self.choice
        return found_or_none(lambda: self._picture(choice.address)) if choice else None

    def _picture(self, address: str) -> CoverPicture | None:
        drawing = self._drawings.get(address)
        if drawing is not None:
            data = etree.tostring(drawing, encoding="utf-8", with_tail=False)
            return read_cover(data, SVG_MEDIA_TYPE, linked=lambda href: self._linked(href, self._page_path(drawing)))
        item = self._package.item(address)
        data = self._package.read(address)
        if item is None or data is None:
            return None
        return read_cover(data, item.picture_type, linked=lambda href: self._linked(href, address))

    def named_pictures(self) -> Iterator[str]:
        described = self._package.described_cover()
        if described is not None:
            yield described.path
        pages = {item.path: item for item, _ in self._package.spine()}
        marked = next((pages[r.path] for r in self._package.cover_references() if r.path in pages), None)
        body = self._body(marked) if marked else None
        picture = next((e for e in body.iter("{*}*") if self.is_picture(e)), None) if body is not None else None
        if picture is not None:
            yield self.address(picture)

    def text_parts(self) -> Iterator[etree._Element]:
        navigation = self._package.navigation()
        for item, is_linear in self._package.spine():
            if not is_linear or item == navigation:
                continue
            body = self._body(item)
            if body is not None:
                yield body

    def address(self, picture: etree._Element) -> str:
        image = picture if local_name(picture) in _IMAGES else _embedded_image(picture)
        page = self._page_path(picture)
        if image is not None:
            return resolve(attribute(image, "src") or attribute(image, "href"), page)
        address = f"{page}#svg-{len(self._drawings) + 1}"
        self._drawings[address] = picture
        return address

    def has_picture(self, address: str) -> bool:
        if address in self._drawings:
            return True
        item = self._package.item(address)
        return item is not None and item.picture_type is not None and self._package.has_file(address)

    def is_heading(self, element: etree._Element) -> bool:
        name = local_name(element)
        if name in _HEADINGS or "subtitle" in element.get("class", "").split() or "subtitle" in epub_types(element):
            return True
        return name in ("hgroup", "header") and any(local_name(child) in _HEADINGS for child in element.iterchildren("{*}*"))

    def is_picture(self, element: etree._Element) -> bool:
        return local_name(element) in _IMAGES or local_name(element) == "svg"

    def is_ruler(self, element: etree._Element) -> bool:
        return local_name(element) == "hr"

    def is_hidden(self, element: etree._Element) -> bool:
        hidden = element.get("hidden")
        return local_name(element) in _NOT_SHOWN or (hidden is not None and hidden.strip().lower() != "until-found")

    def _body(self, item: ManifestItem) -> etree._Element | None:
        if item.path not in self._bodies:
            self._bodies[item.path] = self._read_body(item)
        return self._bodies[item.path]

    def _read_body(self, item: ManifestItem) -> etree._Element | None:
        if item.picture_type == SVG_MEDIA_TYPE:
            root = etree.Element("body")
            etree.SubElement(root, "img", src="/" + quote(item.path))
        else:
            root = self._package.page(item.path)
            if root is None:
                return None
        self._page_paths[root] = item.path
        return next((e for e in root.iter("{*}*") if local_name(e) == "body"), None)

    def _page_path(self, element: etree._Element) -> str:
        return self._page_paths[element.getroottree().getroot()]

    def _linked(self, address: str, base: str) -> bytes | None:
        return self._package.read(resolve(address, base))


def _embedded_image(drawing: etree._Element) -> etree._Element | None:
    """Картинка, которой целиком занят рисунок SVG; None — в нём есть что-то ещё."""
    parts = list(drawing.iterdescendants("{*}*"))
    images = [part for part in parts if local_name(part) in _IMAGES]
    if len(images) != 1 or any(local_name(part) not in _IMAGES | _AROUND_IMAGE for part in parts):
        return None
    return images[0]
