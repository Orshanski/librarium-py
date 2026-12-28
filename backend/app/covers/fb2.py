"""Чтение книги FB2, её ответы правилу обложки (`covers.rule`) и замена обложки в файле.

Правило перенесено из ReaderEngine: FB2/FB2Cover.swift.
"""
import base64
import logging
from collections.abc import Iterator
from pathlib import Path

from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree

from .. import xml_safe
from ..exceptions import BadInputError, DamagedBookError
from ..logging_utils import safe as safe_log
from .free_name import free_name
from .picture import COVER_MEDIA_TYPES, CoverPicture, read_cover
from .rule import attribute, choose, found_or_none, local_name

log = logging.getLogger("librarium.covers.fb2")

TITLE_INFO = "description/title-info"
_XLINK_HREF = "{http://www.w3.org/1999/xlink}href"


def read_fb2(path: str | Path) -> etree._Element:
    """Книга целиком; кодировку берёт из самого файла. Повреждённая — DamagedBookError."""
    data = Path(path).read_bytes()
    try:
        # Картинки лежат в FB2 текстом, большая длиннее обычного предела.
        return xml_safe.fromstring(data, any_length=True)
    except etree.XMLSyntaxError as e:
        log.warning("Cannot read FB2: %s", safe_log(e))
        raise DamagedBookError from e


def _steps(path: str) -> str:
    return "/".join(f"*[local-name()='{name}']" for name in path.split("/"))


def elements(parent: etree._Element, path: str) -> list[etree._Element]:
    """Элементы по пути из имён; пространство имён любое: книги пишут его по-разному или не пишут вовсе."""
    return parent.xpath(_steps(path))


def texts(parent: etree._Element, path: str) -> list[str]:
    return [str(text) for text in parent.xpath(f"{_steps(path)}/text()")]


def _add(parent: etree._Element, name: str) -> etree._Element:
    """Новый элемент в пространстве имён родителя."""
    return etree.SubElement(parent, etree.QName(etree.QName(parent).namespace, name))


def embed_cover(source: str, jpeg: bytes, target: str) -> None:
    """Книга `source` с новой обложкой — в `target`.

    Картинка, названная книгой, заменяется; не названа — добавляется новое вложение с разметкой обложки.
    """
    root = read_fb2(source)
    binaries = _attachments(root)

    image = _cover_image(root)
    cover_id = _picture_id(image) if image is not None else ""
    if not cover_id:
        if image is None:
            title_info = elements(root, TITLE_INFO)
            if not title_info:
                raise BadInputError("FB2 file has no <title-info> element")
            image = _add(_add(title_info[0], "coverpage"), "image")
        cover_id = free_name("cover", lambda name: name in binaries)
        image.set(_XLINK_HREF, f"#{cover_id}")

    binary = binaries.get(cover_id)
    if binary is None:
        binary = _add(root, "binary")
        binary.set("id", cover_id)
    binary.set("content-type", COVER_MEDIA_TYPES["jpg"])
    binary.text = base64.b64encode(jpeg).decode("ascii")

    root.getroottree().write(target, xml_declaration=True, encoding="utf-8")


def _cover_image(root: etree._Element) -> etree._Element | None:
    """Элемент разметки обложки, которым книга называет картинку."""
    return next(iter(elements(root, f"{TITLE_INFO}/coverpage/image")), None)


def _picture_id(image: etree._Element) -> str:
    """Опознаватель вложения, на которое ссылается картинка."""
    parts = attribute(image, "href").split("#")
    return parts[1] if len(parts) > 1 else parts[0]


def _attachments(root: etree._Element) -> dict[str, etree._Element]:
    found: dict[str, etree._Element] = {}
    for binary in root.iter("{*}binary"):
        found.setdefault(binary.get("id") or "", binary)
    return found


def find_cover(root: etree._Element) -> CoverPicture | None:
    def search() -> CoverPicture | None:
        source = _Fb2Cover(root)
        choice = choose(source)
        if choice is None:
            return None
        binary = source.attachments[choice.address]
        return read_cover(base64.b64decode(binary.text.strip()), binary.get("content-type"))

    return found_or_none(search)


class _Fb2Cover:
    def __init__(self, root: etree._Element) -> None:
        self._root = root
        self.attachments = _attachments(root)

    def named_pictures(self) -> Iterator[str]:
        image = _cover_image(self._root)
        if image is not None:
            yield _picture_id(image)

    def text_parts(self) -> Iterator[etree._Element]:
        body = self._root.find("{*}body")
        if body is not None:
            yield body

    def address(self, picture: etree._Element) -> str:
        return _picture_id(picture)

    def has_picture(self, address: str) -> bool:
        binary = self.attachments.get(address)
        return binary is not None and bool((binary.text or "").strip())

    def is_heading(self, element: etree._Element) -> bool:
        return local_name(element) in ("title", "subtitle")

    def is_picture(self, element: etree._Element) -> bool:
        return local_name(element) == "image"

    def is_ruler(self, element: etree._Element) -> bool:
        return False

    def is_hidden(self, element: etree._Element) -> bool:
        return False
