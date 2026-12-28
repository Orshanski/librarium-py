"""Тестовые картинки."""
from io import BytesIO

from PIL import Image


def make_jpeg(width: int = 20, height: int = 20, color="red") -> bytes:
    """Одноцветная JPEG-картинка заданного размера, байтами."""
    return _picture("JPEG", width, height, color)


def make_png(width: int = 20, height: int = 20, color="red") -> bytes:
    return _picture("PNG", width, height, color)


def _picture(fmt: str, width: int, height: int, color) -> bytes:
    buf = BytesIO()
    Image.new("RGB", (width, height), color).save(buf, format=fmt)
    return buf.getvalue()
