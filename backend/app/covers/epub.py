"""Описание книги EPUB и её ответы правилу обложки (`covers.rule`).

Перенос из ReaderEngine: EPUB/EPUBCoverPicture.swift, EPUBPackage.swift, EPUBPath.swift, EPUBReadingPages.swift.
"""
import logging
import posixpath
import zipfile
from collections.abc import Generator, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree

from .. import xml_safe
from ..exceptions import DamagedBookError
from ..logging_utils import safe as safe_log
from ..zip_utils import open_zip, safe_zip_read
from .picture import SVG_MEDIA_TYPE, CoverPicture, picture_type, read_cover
from .rule import Choice, attribute, choose, found_or_none, local_name

log = logging.getLogger("librarium.covers.epub")

_CONTAINER_NS = {"n": "urn:oasis:names:tc:opendocument:xmlns:container"}
_OPF_NS = {"n": "http://www.idpf.org/2007/opf"}
_HEADINGS = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})
_IMAGES = frozenset({"img", "image"})
_NOT_SHOWN = frozenset({"script", "style", "template"})
_AROUND_IMAGE = frozenset({"g", "title", "desc", "metadata"})


@dataclass(frozen=True)
class ManifestItem:
    element: etree._Element
    path: str
    """Путь файла в архиве."""
    picture_type: str | None
    """None — файл не картинка."""
    properties: tuple[str, ...]


@dataclass(frozen=True)
class _Reference:
    types: tuple[str, ...]
    path: str


class EpubPackage:
    """Описание книги (OPF); открывает его `open_epub`."""

    def __init__(self, zf: zipfile.ZipFile) -> None:
        self._zf = zf
        self._names = frozenset(zf.namelist())
        try:
            container = xml_safe.fromstring(safe_zip_read(zf, "META-INF/container.xml"))
            self.opf_path: str = container.xpath("n:rootfiles/n:rootfile/@full-path", namespaces=_CONTAINER_NS)[0]
            self.opf = xml_safe.fromstring(safe_zip_read(zf, self.opf_path))
            self.metadata: etree._Element = self.opf.xpath("n:metadata", namespaces=_OPF_NS)[0]
            self.manifest: etree._Element = self.opf.xpath("n:manifest", namespaces=_OPF_NS)[0]
        except (KeyError, IndexError, etree.XMLSyntaxError) as e:
            log.warning("Cannot read EPUB package: %s", safe_log(e))
            raise DamagedBookError from e
        self.items = [
            ManifestItem(
                element, resolve(element.get("href", ""), self.opf_path),
                picture_type(element.get("media-type")), tuple(element.get("properties", "").split()),
            )
            for element in self.manifest.iterfind("{*}item")
        ]
        self._by_id = {item.element.get("id"): item for item in self.items}
        self._by_path = {item.path: item for item in reversed(self.items)}

    def item(self, path: str) -> ManifestItem | None:
        return self._by_path.get(path)

    def read(self, path: str) -> bytes | None:
        return safe_zip_read(self._zf, path) if path in self._names else None

    def has_file(self, path: str) -> bool:
        return path in self._names

    def page(self, path: str) -> etree._Element | None:
        """None — страницы нет в архиве, она пуста или не разбирается."""
        data = self.read(path)
        if data is None:
            return None
        try:
            return xml_safe.page(data)
        except etree.LxmlError:
            return None

    def spine(self) -> Iterator[tuple[ManifestItem, bool]]:
        """Страницы книги; второе — страница стоит в порядке чтения."""
        for reference in self.opf.iterfind("{*}spine/{*}itemref"):
            item = self._by_id.get(reference.get("idref"))
            if item is not None:
                yield item, reference.get("linear") != "no"

    def navigation(self) -> ManifestItem | None:
        return next((item for item in self.items if "nav" in item.properties), None)

    def cover_references(self) -> list[_Reference]:
        """Пометки «обложка»: сначала ориентиры оглавления, затем guide."""
        return [r for r in self._landmarks() + self._guide() if "cover" in r.types]

    def described_cover(self) -> ManifestItem | None:
        """Картинка, названная обложкой в описании книги."""
        meta = next((m.get("content", "") for m in self.metadata.iterfind("{*}meta[@name='cover']")), "")
        guide = next((r.path for r in self._guide() if "cover" in r.types), "")
        candidates = (
            next((item for item in self.items if "cover-image" in item.properties and item.picture_type), None),
            self._by_id.get(meta) if meta else None,
            self.item(resolve(meta, self.opf_path)),
            self._by_id.get("cover-image"),
            self.item(guide),
        )
        return next((item for item in candidates if item is not None and item.picture_type), None)

    def _guide(self) -> list[_Reference]:
        return [
            _Reference(tuple(element.get("type", "").split()), resolve(element.get("href", ""), self.opf_path))
            for element in self.opf.iterfind("{*}guide/{*}reference")
        ]

    def _landmarks(self) -> list[_Reference]:
        navigation = self.navigation()
        root = self.page(navigation.path) if navigation else None
        if navigation is None or root is None:
            return []
        nav = next((n for n in root.iter("{*}nav") if "landmarks" in _epub_types(n)), None)
        if nav is None:
            return []
        return [_Reference(_epub_types(a), resolve(a.get("href", ""), navigation.path)) for a in nav.iter("{*}a")]


@contextmanager
def open_epub(path: str | Path) -> Generator[tuple[zipfile.ZipFile, EpubPackage]]:
    """Архив книги и её описание; нечитаемое, в том числе внутри with-блока, — DamagedBookError."""
    try:
        with open_zip(path) as zf:
            yield zf, EpubPackage(zf)
    except zipfile.BadZipFile as e:
        log.warning("Cannot read EPUB archive: %s", safe_log(e))
        raise DamagedBookError from e


def resolve(address: str, base: str) -> str:
    """Адрес, записанный в файле `base`, — путём в архиве; внешний возвращается как есть."""
    if urlsplit(address).scheme:
        return address
    path = unquote(address.split("#")[0].split("?")[0])
    if not path:
        return ""
    return posixpath.normpath(posixpath.join("/", posixpath.dirname(base), path)).lstrip("/")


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
        if name in _HEADINGS or "subtitle" in element.get("class", "").split() or "subtitle" in _epub_types(element):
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


def _epub_types(element: etree._Element) -> tuple[str, ...]:
    value = element.get("{http://www.idpf.org/2007/ops}type") or element.get("epub:type") or ""
    return tuple(value.split())
