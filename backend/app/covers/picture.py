"""Картинка обложки: вид по содержимому, рисунок SVG — растром."""
import base64
import logging
from collections.abc import Callable
from io import BytesIO

import resvg_py
from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree
from PIL import Image

from .. import xml_safe
from ..logging_utils import safe as safe_log

log = logging.getLogger("librarium.covers.picture")

SVG_MEDIA_TYPE = "image/svg+xml"
COVER_MEDIA_TYPES = {
    "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png",
    "gif": "image/gif", "webp": "image/webp",
}
"""Допустимые расширения файла обложки и их медиатипы."""
MEDIA_TYPE_TO_EXT = {
    media_type: ext for ext, media_type in COVER_MEDIA_TYPES.items() if ext != "jpeg"
} | {"image/jpg": "jpg"}
_SVG_HEIGHT = 2868

LinkedFile = Callable[[str], bytes | None]
"""Файл книги по адресу, записанному внутри рисунка."""


def stored_cover(data: bytes, media_type: str, linked: LinkedFile) -> tuple[bytes | None, str | None]:
    """Обложка и расширение, с которыми она хранится; `media_type` — вид, объявленный книгой."""
    if media_type == SVG_MEDIA_TYPE or b"<svg" in data[:1024]:
        drawn = _rasterize(data, linked)
        return (drawn, "jpg") if drawn else (None, None)
    return _shown_everywhere(data) or (None, None)


def _shown_everywhere(data: bytes) -> tuple[bytes, str] | None:
    """Картинка в виде, который показывает любой браузер, и её расширение; None — не распознана."""
    try:
        with Image.open(BytesIO(data)) as image:
            # MPO — JPEG с дополнительными кадрами, так пишут некоторые камеры.
            ext = "jpg" if image.format == "MPO" else MEDIA_TYPE_TO_EXT.get(image.get_format_mimetype() or "")
        return (data, ext) if ext else (to_jpeg(data), "jpg")
    except (OSError, Image.DecompressionBombError) as e:
        log.warning("Cannot read cover picture: %s", safe_log(e))
        return None


def to_jpeg(image_bytes: bytes) -> bytes:
    """Convert image bytes to JPEG. If already JPEG, return as-is."""
    if image_bytes[:2] == b"\xff\xd8":
        return image_bytes
    img = Image.open(BytesIO(image_bytes))
    img = img.convert("RGB")
    buf = BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return buf.getvalue()


def _rasterize(data: bytes, linked: LinkedFile) -> bytes | None:
    try:
        root = xml_safe.fromstring(data)
        _inline_pictures(root, linked)
        markup = etree.tostring(root.getroottree(), encoding="unicode")
        return to_jpeg(resvg_py.svg_to_bytes(svg_string=markup, height=_SVG_HEIGHT, background="#ffffff"))
    except (etree.LxmlError, ValueError, OSError) as e:
        log.warning("Cannot rasterize SVG cover: %s", safe_log(e))
        return None


def _inline_pictures(root: etree._Element, linked: LinkedFile) -> None:
    """Картинки книги, на которые ссылается рисунок, вписываются в него самого.

    Прочие адреса убираются: рисовальщик искал бы их на диске сервера.
    """
    for image in root.iter("{*}image"):
        for key, address in list(image.attrib.items()):
            if etree.QName(key).localname != "href" or address.startswith("data:"):
                continue
            content = linked(address)
            shown = _shown_everywhere(content) if content is not None else None
            if shown is None:
                del image.attrib[key]
                continue
            data, ext = shown
            image.set(key, f"data:{COVER_MEDIA_TYPES[ext]};base64,{base64.b64encode(data).decode('ascii')}")
