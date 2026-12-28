"""Картинка обложки: вид по содержимому, рисунок SVG — растром."""
import base64
import logging
import re
from collections.abc import Callable
from dataclasses import dataclass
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
NOT_A_PICTURE = "Файл не является изображением или повреждён"
_SVG_HEIGHT = 2868
# Прочие виды не открываются: ради EPS, например, Pillow запускает Ghostscript.
_READ_FORMATS = ("JPEG", "PNG", "GIF", "WEBP", "BMP", "TIFF")
# Начало картинок, которые бывают у человека, но обложкой не принимаются.
_OTHER_KINDS = re.compile(
    rb"....ftyp(avi[fs]|hei[cfsx]|hev[cx]|mif1|msf1)"  # AVIF, HEIC
    rb"|\x00\x00\x01\x00"  # ICO
    rb"|\x00\x00\x00\x0cjP  |\xff\x4f\xff\x51"  # JPEG 2000
    rb"|\x00\x00\x00\x0cJXL |\xff\x0a"  # JPEG XL
    rb"|8BPS",  # PSD
    re.DOTALL,
)
Image.MAX_IMAGE_PIXELS = 25_000_000

LinkedFile = Callable[[str], bytes | None]
"""Файл книги по адресу, записанному внутри рисунка."""


@dataclass(frozen=True)
class CoverPicture:
    """Картинка в виде, который показывает любой браузер."""
    data: bytes
    ext: str
    damaged: bool = False
    """Прочиталась не вся."""


def picture_type(content_type: str | None) -> str | None:
    """Вид картинки по объявленному (Content-Type, описание книги); None — не объявлен или это не картинка."""
    media_type = (content_type or "").split(";")[0].strip().lower()
    return media_type if media_type.startswith("image/") else None


def read_cover(data: bytes, declared: str | None, linked: LinkedFile = lambda _address: None) -> CoverPicture | None:
    """Обложка, какой она хранится; `declared` — объявленный вид. None — картинка обложкой быть не может."""
    if picture_type(declared) == SVG_MEDIA_TYPE or b"<svg" in data[:1024]:
        drawn = _rasterize(data, linked)
        return CoverPicture(drawn, "jpg") if drawn else None
    return _shown_everywhere(data)


def why_not_a_cover(data: bytes) -> str:
    """Причина для человека, почему картинка обложкой не принята."""
    return "Такой вид картинки не поддерживается" if _OTHER_KINDS.match(data) else NOT_A_PICTURE


def _shown_everywhere(data: bytes) -> CoverPicture | None:
    # На испорченных данных Pillow бросает разные ошибки, не только OSError.
    try:
        with Image.open(BytesIO(data), formats=_READ_FORMATS) as image:
            # MPO — JPEG с дополнительными кадрами, так пишут некоторые камеры.
            ext = "jpg" if image.format == "MPO" else MEDIA_TYPE_TO_EXT.get(image.get_format_mimetype() or "")
            if ext is None:
                return CoverPicture(_jpeg(image), "jpg")
            return CoverPicture(data, ext, damaged=not _reads_whole(image))
    except Exception as e:
        log.warning("Cannot read cover picture: %s", safe_log(e))
        return None


def _reads_whole(image: Image.Image) -> bool:
    try:
        image.load()
    except Exception as e:
        log.warning("Cover picture is damaged: %s", safe_log(e))
        return False
    return True


def on_white(image: Image.Image) -> Image.Image:
    """Картинка без прозрачности: под прозрачным — белое."""
    if not image.has_transparency_data:
        return image.convert("RGB")
    picture = image.convert("RGBA")
    return Image.alpha_composite(Image.new("RGBA", picture.size, "white"), picture).convert("RGB")


def to_jpeg(image_bytes: bytes) -> bytes:
    """Convert image bytes to JPEG. If already JPEG, return as-is."""
    if image_bytes[:2] == b"\xff\xd8":
        return image_bytes
    with Image.open(BytesIO(image_bytes), formats=_READ_FORMATS) as image:
        return _jpeg(image)


def _jpeg(image: Image.Image) -> bytes:
    buf = BytesIO()
    on_white(image).save(buf, format="JPEG", quality=85)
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
            encoded = base64.b64encode(shown.data).decode("ascii")
            image.set(key, f"data:{COVER_MEDIA_TYPES[shown.ext]};base64,{encoded}")
