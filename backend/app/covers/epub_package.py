"""Описание книги EPUB (OPF): что в книге лежит, что названо обложкой и как назвать новую.

Перенос из ReaderEngine: EPUBPackage.swift, EPUBPath.swift.
"""
import logging
import posixpath
import zipfile
from collections.abc import Generator, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote, urlsplit

from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree

from .. import xml_safe
from ..exceptions import DamagedBookError
from ..logging_utils import safe as safe_log
from ..zip_utils import open_zip, safe_zip_read
from .free_name import free_name
from .picture import COVER_MEDIA_TYPES, SVG_MEDIA_TYPE, picture_type

log = logging.getLogger("librarium.covers.epub_package")

_CONTAINER_NS = {"n": "urn:oasis:names:tc:opendocument:xmlns:container"}
_OPF = "http://www.idpf.org/2007/opf"
_OPF_NS = {"n": _OPF}
_COVER_META = "{*}meta[@name='cover']"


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
    """Описание книги; открывает его `open_epub`."""

    def __init__(self, zf: zipfile.ZipFile) -> None:
        self._zf = zf
        self._names = frozenset(zf.namelist())
        try:
            container = xml_safe.fromstring(safe_zip_read(zf, "META-INF/container.xml"))
            self._opf_path: str = container.xpath("n:rootfiles/n:rootfile/@full-path", namespaces=_CONTAINER_NS)[0]
            self._opf = xml_safe.fromstring(safe_zip_read(zf, self._opf_path))
            self.metadata: etree._Element = self._opf.xpath("n:metadata", namespaces=_OPF_NS)[0]
            self._manifest: etree._Element = self._opf.xpath("n:manifest", namespaces=_OPF_NS)[0]
        except (KeyError, IndexError, etree.XMLSyntaxError) as e:
            log.warning("Cannot read EPUB package: %s", safe_log(e))
            raise DamagedBookError from e
        self._items = [
            ManifestItem(
                element, resolve(element.get("href", ""), self._opf_path),
                picture_type(element.get("media-type")), tuple(element.get("properties", "").split()),
            )
            for element in self._manifest.iterfind("{*}item")
        ]
        self._by_id = {item.element.get("id"): item for item in self._items}
        self._by_path = {item.path: item for item in reversed(self._items)}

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
        for reference in self._opf.iterfind("{*}spine/{*}itemref"):
            item = self._by_id.get(reference.get("idref"))
            if item is not None:
                yield item, reference.get("linear") != "no"

    def navigation(self) -> ManifestItem | None:
        return next((item for item in self._items if "nav" in item.properties), None)

    def cover_references(self) -> list[_Reference]:
        """Пометки «обложка»: сначала ориентиры оглавления, затем guide."""
        return [r for r in self._landmarks() + self._guide() if "cover" in r.types]

    def described_cover(self) -> ManifestItem | None:
        """Картинка, названная обложкой в описании книги."""
        meta = next((m.get("content", "") for m in self.metadata.iterfind(_COVER_META)), "")
        guide = next((r.path for r in self._guide() if "cover" in r.types), "")
        candidates = (
            next((item for item in self._items if "cover-image" in item.properties and item.picture_type), None),
            self._by_id.get(meta) if meta else None,
            self.item(resolve(meta, self._opf_path)),
            self._by_id.get("cover-image"),
            self.item(guide),
        )
        return next((item for item in candidates if item is not None and item.picture_type), None)

    def write_with_cover(self, jpeg: bytes, named: str | None, target: str) -> None:
        """Записать в `target` книгу с новой обложкой.

        `named` — картинка, которую книга сама назвала обложкой: новая ложится на её место. Рисунок SVG
        остаётся как есть, новая обложка тогда добавляется файлом, и книга называет её вместо прежней.
        """
        item = self.item(named) if named else None
        if item is not None and item.picture_type != SVG_MEDIA_TYPE:
            item.element.set("media-type", COVER_MEDIA_TYPES["jpg"])
            cover_path = item.path
        else:
            cover_path = self._name_new_cover()
        written = {
            self._opf_path: etree.tostring(self._opf, xml_declaration=True, encoding="utf-8"),
            cover_path: jpeg,
        }
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as zf_out:
            for entry in self._zf.infolist():
                content = written.pop(entry.filename, None)
                zf_out.writestr(entry, safe_zip_read(self._zf, entry.filename) if content is None else content)
            for name, content in written.items():
                zf_out.writestr(name, content)

    def _name_new_cover(self) -> str:
        """Описание называет обложкой новый файл, прежние пометки сняты. Возвращает путь файла в архиве."""
        for item in self._items:
            if "cover-image" in item.properties:
                others = [name for name in item.properties if name != "cover-image"]
                if others:
                    item.element.set("properties", " ".join(others))
                else:
                    del item.element.attrib["properties"]
        for meta in self.metadata.findall(_COVER_META):
            self.metadata.remove(meta)

        item_id = free_name("cover-image", lambda name: name in self._by_id)
        href = free_name("cover", lambda name: self.has_file(resolve(f"{name}.jpg", self._opf_path))) + ".jpg"
        etree.SubElement(
            self._manifest, f"{{{_OPF}}}item",
            {"id": item_id, "href": href, "media-type": COVER_MEDIA_TYPES["jpg"], "properties": "cover-image"},
        )
        etree.SubElement(self.metadata, f"{{{_OPF}}}meta", name="cover", content=item_id)
        return resolve(href, self._opf_path)

    def _guide(self) -> list[_Reference]:
        return [
            _Reference(tuple(element.get("type", "").split()), resolve(element.get("href", ""), self._opf_path))
            for element in self._opf.iterfind("{*}guide/{*}reference")
        ]

    def _landmarks(self) -> list[_Reference]:
        navigation = self.navigation()
        root = self.page(navigation.path) if navigation else None
        if navigation is None or root is None:
            return []
        nav = next((n for n in root.iter("{*}nav") if "landmarks" in epub_types(n)), None)
        if nav is None:
            return []
        return [_Reference(epub_types(a), resolve(a.get("href", ""), navigation.path)) for a in nav.iter("{*}a")]


@contextmanager
def open_epub(path: str | Path) -> Generator[EpubPackage]:
    """Описание книги, пока открыт её архив; нечитаемое, в том числе внутри with-блока, — DamagedBookError."""
    try:
        with open_zip(path) as zf:
            yield EpubPackage(zf)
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


def epub_types(element: etree._Element) -> tuple[str, ...]:
    value = element.get("{http://www.idpf.org/2007/ops}type") or element.get("epub:type") or ""
    return tuple(value.split())
