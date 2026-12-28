"""Чтение книги FB2 и её ответы правилу обложки (`covers.rule`); перенос FB2/FB2Cover.swift из ReaderEngine."""
import base64
import logging
from collections.abc import Iterator
from pathlib import Path

from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree

from .. import xml_safe
from ..exceptions import DamagedBookError
from ..logging_utils import safe as safe_log
from .picture import CoverPicture, read_cover
from .rule import attribute, choose, found_or_none, local_name

log = logging.getLogger("librarium.covers.fb2")

_COVER_IMAGE = (
    "/*[local-name()='FictionBook']/*[local-name()='description']/*[local-name()='title-info']"
    "/*[local-name()='coverpage']/*[local-name()='image']"
)


def read_fb2(path: str | Path) -> etree._Element:
    """Книга целиком; кодировку берёт из самого файла. Повреждённая — DamagedBookError."""
    data = Path(path).read_bytes()
    try:
        return xml_safe.fromstring(data)
    except etree.XMLSyntaxError as e:
        log.warning("Cannot read FB2: %s", safe_log(e))
        raise DamagedBookError from e


def cover_image(root: etree._Element) -> etree._Element | None:
    """Элемент разметки обложки, которым книга называет картинку."""
    return next(iter(root.xpath(_COVER_IMAGE)), None)


def picture_id(image: etree._Element) -> str:
    """Опознаватель вложения, на которое ссылается картинка."""
    parts = attribute(image, "href").split("#")
    return parts[1] if len(parts) > 1 else parts[0]


def attachments(root: etree._Element) -> dict[str, etree._Element]:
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
        self.attachments = attachments(root)

    def named_pictures(self) -> Iterator[str]:
        image = cover_image(self._root)
        if image is not None:
            yield picture_id(image)

    def text_parts(self) -> Iterator[etree._Element]:
        body = self._root.find("{*}body")
        if body is not None:
            yield body

    def address(self, picture: etree._Element) -> str:
        return picture_id(picture)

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
