"""Одно правило годности картинки: обложка из книги, выбранная руками, скачанная для PDF."""
from io import BytesIO

import pytest
from PIL import Image

from app.covers.picture import CoverPicture, on_white, read_cover, to_jpeg
from app.enrichers.cover_fetcher import fetch_cover
from app.parsers import parse_book
from tests._helpers import assert_error, assert_ok
from tests._helpers.books import make_epub
from tests._helpers.covers import choose_cover
from tests._helpers.http import answer, answering
from tests._helpers.images import make_jpeg

SVG = b"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 30"><rect width="20" height="30" fill="#0000ff"/></svg>"""


def _picture(fmt: str, mode: str = "RGB", color: str | tuple[int, ...] = "red") -> bytes:
    buf = BytesIO()
    Image.new(mode, (300, 400), color).save(buf, format=fmt)
    return buf.getvalue()


def _noise(fmt: str) -> bytes:
    """Картинка, у которой пропавшая половина файла — заметная часть содержимого."""
    buf = BytesIO()
    Image.effect_noise((300, 400), 80).convert("RGB").save(buf, format=fmt)
    return buf.getvalue()


def _halved(fmt: str) -> bytes:
    data = _noise(fmt)
    return data[:len(data) // 2]


def _pixel(data: bytes) -> tuple[int, ...]:
    color = Image.open(BytesIO(data)).convert("RGB").getpixel((150, 200))
    assert isinstance(color, tuple)
    return color


def _choose_by_hand(client, content: bytes, name: str, media_type: str):
    return client.post("/api/books/2/cover", files={"file": (name, content, media_type)})


def _from_book(tmp_path, content: bytes, media_type: str = "image/jpeg"):
    manifest = f'<item id="a" href="a.bin" media-type="{media_type}" properties="cover-image"/>'
    return parse_book(str(make_epub(tmp_path / "b.epub", {"a.bin": content}, manifest)), "epub").cover


class TestChosenByHand:
    @pytest.mark.parametrize(("fmt", "name", "media_type"), [
        ("TIFF", "cover.tiff", "image/tiff"),
        ("BMP", "cover.bmp", "image/bmp"),
    ])
    def test_picture_browsers_do_not_show_becomes_jpeg(self, admin_client, tmp_path, fmt, name, media_type):
        content = _picture(fmt)
        address = assert_ok(_choose_by_hand(admin_client, content, name, media_type))["tempCoverUrl"]
        shown = admin_client.get(address)
        assert shown.headers["content-type"] == "image/jpeg"
        assert CoverPicture(shown.content, "jpg") == _from_book(tmp_path, content, media_type)

    def test_kind_is_read_from_content_and_not_from_name(self, admin_client):
        content = _picture("PNG")
        assert_ok(admin_client.put("/api/books/2", json={"coverTempId": choose_cover(admin_client, 2, content)}))
        cover = admin_client.get("/api/covers/2?full=1")
        assert (cover.headers["content-type"], cover.content) == ("image/png", content)

    def test_svg_is_drawn(self, admin_client):
        address = assert_ok(_choose_by_hand(admin_client, SVG, "cover.svg", "image/svg+xml"))["tempCoverUrl"]
        shown = admin_client.get(address)
        assert shown.headers["content-type"] == "image/jpeg"
        assert _pixel(shown.content)[2] > 240

    def test_declared_svg_is_drawn_whatever_the_file_starts_with(self, admin_client):
        content = b"<!--" + b" " * 2000 + b"-->" + SVG
        assert_ok(_choose_by_hand(admin_client, content, "cover.svg", "Image/SVG+xml; charset=utf-8"))

    @pytest.mark.parametrize("fmt", ["JPEG", "PNG", "GIF", "BMP", "TIFF"])
    def test_damaged_picture_is_refused(self, admin_client, fmt):
        # BMP и TIFF проверяет перевод в JPEG, остальные — чтение целиком. Краснеют все,
        # если Pillow разрешить дочитывать обрезанное (LOAD_TRUNCATED_IMAGES).
        resp = _choose_by_hand(admin_client, _halved(fmt), "cover.jpg", "image/jpeg")
        assert_error(resp, 400, message_matches="не является изображением или повреждён")


    @pytest.mark.parametrize("content", [
        _picture("AVIF"), _picture("ICO"), _picture("JPEG2000"), b"\x00\x00\x00\x18ftypheic" + bytes(40),
    ], ids=["AVIF", "ICO", "JPEG 2000", "HEIC"])
    def test_whole_picture_of_another_kind_is_not_called_damaged(self, admin_client, content):
        resp = _choose_by_hand(admin_client, content, "cover.jpg", "image/jpeg")
        assert_error(resp, 400, message_matches="Такой вид картинки не поддерживается")


@pytest.mark.parametrize(("fmt", "ext"), [("JPEG", "jpg"), ("PNG", "png"), ("GIF", "gif")])
def test_damaged_picture_of_a_book_is_kept(tmp_path, fmt, ext):
    content = _halved(fmt)
    assert _from_book(tmp_path, content) == CoverPicture(content, ext, damaged=True)


class TestDownloadedForPdf:
    @staticmethod
    def _fetch(content: bytes, media_type: str):
        with answering({"https://example.com/cover": answer(content=content, content_type=media_type)}):
            return fetch_cover("https://example.com/cover")

    def test_not_a_picture(self):
        assert self._fetch(b"<html>gone</html>", "image/jpeg") is None

    def test_kind_is_read_from_content(self):
        content = _picture("PNG")
        assert self._fetch(content, "image/jpeg") == CoverPicture(content, "png")


class TestTransparency:
    CLEAR = (0, 0, 0, 0)

    @pytest.mark.parametrize("fmt", ["PNG", "WEBP", "TIFF"])
    def test_becomes_white_in_jpeg(self, fmt):
        assert _pixel(to_jpeg(_picture(fmt, "RGBA", self.CLEAR))) == (255, 255, 255)

    def test_palette_and_partial(self):
        palette = Image.new("P", (10, 10), 0)
        palette.putpalette([0, 0, 0])
        palette.info["transparency"] = 0
        assert on_white(palette).getpixel((5, 5)) == (255, 255, 255)
        assert on_white(Image.new("RGBA", (10, 10), (0, 0, 0, 128))).getpixel((5, 5)) == (127, 127, 127)

    def test_thumbnail_is_white(self, admin_client):
        temp_id = choose_cover(admin_client, 2, _picture("PNG", "RGBA", self.CLEAR), "image/png")
        assert_ok(admin_client.put("/api/books/2", json={"coverTempId": temp_id}))
        thumb = admin_client.get("/api/covers/2").content
        assert Image.open(BytesIO(thumb)).convert("RGB").getpixel((50, 50)) == (255, 255, 255)

    def test_original_keeps_transparency(self):
        # Ловит белый фон, положенный под саму обложку, а не только под миниатюру.
        content = _picture("PNG", "RGBA", self.CLEAR)
        assert read_cover(content, "image/png") == CoverPicture(content, "png")


def test_kinds_outside_the_list_are_not_opened(tmp_path):
    # Для EPS Pillow запускает Ghostscript: содержимое чужой книги до него доходить не должно.
    assert _from_book(tmp_path, _picture("EPS")) is None


def test_jpeg_is_stored_as_is():
    # Ловит повторное сжатие: в JPEG переводятся только виды, которых браузер не показывает.
    content = make_jpeg()
    assert read_cover(content, "image/jpeg") == CoverPicture(content, "jpg")
