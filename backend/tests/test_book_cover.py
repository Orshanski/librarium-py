"""Какая картинка файла — обложка: правило Librique (ReaderEngine, BookCover.choose), замена обложки в файле."""
import zipfile
from io import BytesIO

import pytest
from PIL import Image

from app.covers.picture import CoverPicture
from app.parsers import parse_book
from tests._helpers.books import make_epub, make_fb2, page
from tests._helpers.embedding import embed_cover_epub, embed_cover_fb2
from tests._helpers.images import make_jpeg

RED = make_jpeg(color="red")
BLUE = make_jpeg(color="blue")
NEW = make_jpeg(color="green")
UNRECOGNIZED = "не картинка".encode()

PICTURES = (
    '<item id="a" href="a.jpg" media-type="image/jpeg"/>'
    '<item id="b" href="b.jpg" media-type="image/jpeg"/>'
)
PAGE_1 = '<item id="p1" href="p1.xhtml" media-type="application/xhtml+xml"/>'
PAGE_2 = '<item id="p2" href="p2.xhtml" media-type="application/xhtml+xml"/>'
SPINE_1 = '<itemref idref="p1"/>'
SPINE_2 = '<itemref idref="p2"/>'


def _epub_cover(path) -> bytes | None:
    cover = parse_book(str(path), "epub").cover
    return cover.data if cover else None


def _fb2_cover(path) -> bytes | None:
    cover = parse_book(str(path), "fb2").cover
    return cover.data if cover else None


def _pixel(data: bytes, x: float, y: float) -> tuple[int, ...]:
    """Цвет точки; `x` и `y` — доли ширины и высоты."""
    img = Image.open(BytesIO(data)).convert("RGB")
    color = img.getpixel((int(img.width * x), int(img.height * y)))
    assert isinstance(color, tuple)
    return color


class TestEpubNamedCover:
    @pytest.mark.parametrize(
        ("manifest", "metadata", "guide"),
        [
            ('<item id="a" href="a.jpg" media-type="image/jpeg" properties="svg cover-image"/>', "", ""),
            (
                '<item id="cover-image" href="b.jpg" media-type="image/jpeg"/>'
                '<item id="a" href="a.jpg" media-type="image/jpeg" properties="cover-image"/>',
                "", "",
            ),
            (PICTURES, '<meta name="cover" content="a.jpg"/>', ""),
            (PICTURES, "", '<reference type="cover" href="a.jpg"/>'),
        ],
        ids=["несколько свойств", "свойство главнее id", "meta с путём", "guide на картинку"],
    )
    def test_described_picture(self, tmp_path, manifest, metadata, guide):
        book = make_epub(tmp_path / "b.epub", {"a.jpg": RED, "b.jpg": BLUE}, manifest, metadata=metadata, guide=guide)
        assert _epub_cover(book) == RED

    def test_page_marked_in_guide(self, tmp_path):
        files = {"p1.xhtml": page("<p>Текст</p>"), "text/об ложка.xhtml": page('<div><img src="../a.jpg"/></div>'), "a.jpg": RED}
        cover_page = '<item id="c" href="text/%D0%BE%D0%B1%20ложка.xhtml" media-type="application/xhtml+xml"/>'
        book = make_epub(
            tmp_path / "b.epub", files, PAGE_1 + cover_page + PICTURES, SPINE_1 + '<itemref idref="c"/>',
            guide='<reference type="cover" href="text/об%20ложка.xhtml"/>',
        )
        assert _epub_cover(book) == RED

    def test_page_marked_in_landmarks(self, tmp_path):
        nav = page('<nav epub:type="landmarks"><ol><li><a epub:type="cover" href="p2.xhtml">О</a></li></ol></nav>')
        files = {"nav.xhtml": nav, "p1.xhtml": page("<p>Текст</p>"), "p2.xhtml": page('<img src="a.jpg"/>'), "a.jpg": RED}
        nav_item = '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
        book = make_epub(tmp_path / "b.epub", files, nav_item + PAGE_1 + PAGE_2 + PICTURES, SPINE_1 + SPINE_2)
        assert _epub_cover(book) == RED

    def test_kind_is_read_from_content(self, tmp_path):
        manifest = '<item id="a" href="cover_thumbnail" media-type="image/jpeg" properties="cover-image"/>'
        meta = parse_book(str(make_epub(tmp_path / "b.epub", {"cover_thumbnail": RED}, manifest)), "epub")
        assert meta.cover == CoverPicture(RED, "jpg")

    @pytest.mark.parametrize("declared", ["Image/JPEG", " image/jpeg; charset=binary"])
    def test_kind_is_declared_loosely(self, tmp_path, declared):
        manifest = f'<item id="a" href="a.jpg" media-type="{declared}" properties="cover-image"/>'
        assert _epub_cover(make_epub(tmp_path / "b.epub", {"a.jpg": RED}, manifest)) == RED


class TestEpubLeadingPicture:
    def _book(self, tmp_path, first: str, second: str = "", spine: str = SPINE_1 + SPINE_2, metadata: str = ""):
        files = {"p1.xhtml": page(first), "p2.xhtml": page(second), "a.jpg": RED, "b.jpg": BLUE}
        return make_epub(tmp_path / "b.epub", files, PAGE_1 + PAGE_2 + PICTURES, spine, metadata=metadata)

    @pytest.mark.parametrize(
        "first",
        [
            '<div><img src="a.jpg"/></div><p>Текст</p>',
            '<h1>Глава</h1><p> </p><p><img src="a.jpg"/></p>',
            '<header><h2>Глава</h2><p>Часть</p></header><img src="a.jpg"/>',
            '<p class="subtitle">Повесть</p><img src="a.jpg"/>',
            '<p hidden="hidden">Скрыто</p><!-- заметка --><img src="a.jpg"/>',
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="a.jpg"/></svg>',
        ],
        ids=["сразу", "после заголовка", "после header", "после подзаголовка", "после скрытого", "в обёртке svg"],
    )
    def test_picture_opens_the_text(self, tmp_path, first):
        assert _epub_cover(self._book(tmp_path, first)) == RED

    def test_next_page_when_first_has_only_heading(self, tmp_path):
        assert _epub_cover(self._book(tmp_path, "<h1>Книга</h1>", '<img src="a.jpg"/>')) == RED

    def test_page_outside_reading_order_is_skipped(self, tmp_path):
        spine = '<itemref idref="p1" linear="no"/>' + SPINE_2
        assert _epub_cover(self._book(tmp_path, '<img src="b.jpg"/>', '<img src="a.jpg"/>', spine)) == RED

    def test_named_picture_missing_in_file(self, tmp_path):
        metadata = '<meta name="cover" content="нет.jpg"/>'
        assert _epub_cover(self._book(tmp_path, '<img src="a.jpg"/>', metadata=metadata)) == RED

    # Ловит правило, которое берёт первую картинку, не остановившись на тексте или линейке до неё.
    @pytest.mark.parametrize(
        "before", ["<p>Текст</p>", "<blockquote><p>Эпиграф</p></blockquote>", "<hr/>"], ids=["текст", "эпиграф", "линейка"],
    )
    def test_no_cover_when_something_precedes(self, tmp_path, before):
        assert _epub_cover(self._book(tmp_path, before + '<img src="a.jpg"/>')) is None


class TestUnrecognizedPicture:
    """Правило выбирает картинку, не глядя в неё: не распознана — обложки нет, следующая не ищется."""

    def test_epub(self, tmp_path):
        manifest = PAGE_1 + PICTURES.replace('id="b"', 'id="b" properties="cover-image"')
        files = {"a.jpg": RED, "b.jpg": UNRECOGNIZED, "p1.xhtml": page('<img src="a.jpg"/>')}
        assert _epub_cover(make_epub(tmp_path / "b.epub", files, manifest, SPINE_1)) is None

    def test_fb2(self, tmp_path):
        book = make_fb2(
            tmp_path / "b.fb2", '<section><image l:href="#a"/><p>Т</p></section>', {"a": RED, "b": UNRECOGNIZED},
            coverpage='<coverpage><image l:href="#b"/></coverpage>',
        )
        assert _fb2_cover(book) is None


class TestSvgCover:
    ITEM = '<item id="s" href="img/cover.svg" media-type="image/svg+xml" properties="cover-image"/>'

    def _cover(self, tmp_path, drawing: str, files: dict[str, bytes] | None = None):
        book = make_epub(tmp_path / "b.epub", {"img/cover.svg": drawing.encode(), **(files or {})}, self.ITEM)
        cover = parse_book(str(book), "epub").cover
        assert cover is not None and cover.ext == "jpg"
        return cover.data

    def test_styles_and_white_background(self, tmp_path):
        cover = self._cover(
            tmp_path,
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 200"><style>.box{fill:#00f}</style>'
            '<rect class="box" width="100" height="100"/></svg>',
        )
        r, g, b = _pixel(cover, 0.5, 0.25)
        assert b > 200 and r < 60 and g < 60
        assert min(_pixel(cover, 0.5, 0.75)) > 240

    def test_picture_from_archive(self, tmp_path):
        cover = self._cover(
            tmp_path,
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 20 20">'
            '<image width="20" height="20" xlink:href="../a.jpg"/></svg>',
            {"a.jpg": RED},
        )
        r, g, b = _pixel(cover, 0.5, 0.5)
        assert r > 200 and g < 60 and b < 60

    def test_unrecognized_picture_does_not_spoil_the_drawing(self, tmp_path):
        cover = self._cover(
            tmp_path,
            '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 20 20">'
            '<rect width="20" height="20" fill="#f00"/><image width="20" height="20" xlink:href="../a.jpg"/></svg>',
            {"a.jpg": UNRECOGNIZED},
        )
        r, g, b = _pixel(cover, 0.5, 0.5)
        assert r > 200 and g < 60 and b < 60

    def test_drawing_inside_page(self, tmp_path):
        drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#f00"/></svg>'
        book = make_epub(tmp_path / "b.epub", {"p1.xhtml": page(drawing)}, PAGE_1, SPINE_1)
        cover = _epub_cover(book)
        assert cover is not None
        r, g, b = _pixel(cover, 0.5, 0.5)
        assert r > 200 and g < 60 and b < 60


class TestFb2Cover:
    def test_leading_picture_without_coverpage(self, tmp_path):
        body = '<title><p>Книга</p></title><section><title><p>1</p></title><empty-line/><p><image l:href="#a"/></p><p>Т</p></section>'
        assert _fb2_cover(make_fb2(tmp_path / "b.fb2", body, {"a": RED})) == RED

    def test_leading_picture_when_named_one_is_missing(self, tmp_path):
        book = make_fb2(
            tmp_path / "b.fb2", '<section><image l:href="#a"/><p>Т</p></section>', {"a": RED},
            coverpage='<coverpage><image l:href="#нет"/></coverpage>',
        )
        assert _fb2_cover(book) == RED

    # Ловит правило, которое берёт первую картинку книги, не остановившись на тексте до неё.
    @pytest.mark.parametrize(
        "body",
        [
            '<epigraph><p>Эпиграф</p></epigraph><section><image l:href="#a"/></section>',
            '<section><p>Текст</p><image l:href="#a"/></section>',
        ],
        ids=["эпиграф", "текст"],
    )
    def test_no_cover_when_something_precedes(self, tmp_path, body):
        assert _fb2_cover(make_fb2(tmp_path / "b.fb2", body, {"a": RED})) is None


class TestReplaceInEpub:
    """После замены та же книга, прочитанная заново, отдаёт новую обложку, а текст цел."""

    def _names(self, book) -> list[str]:
        with zipfile.ZipFile(book) as zf:
            return zf.namelist()

    def _read(self, book, name: str) -> bytes:
        with zipfile.ZipFile(book) as zf:
            return zf.read(name)

    def test_marked_page_picture_is_replaced_in_place(self, tmp_path):
        files = {"p1.xhtml": page('<img src="a.jpg"/>'), "a.jpg": RED}
        guide = '<reference type="cover" href="p1.xhtml"/>'
        book = make_epub(tmp_path / "b.epub", files, PAGE_1 + PICTURES, SPINE_1, guide=guide)
        names = self._names(book)
        embed_cover_epub(book, NEW)
        assert self._read(book, "OPS/a.jpg") == NEW
        assert self._names(book) == names
        assert _epub_cover(book) == NEW

    def test_media_type_follows_the_content(self, tmp_path):
        png = BytesIO()
        Image.new("RGB", (5, 5), "red").save(png, format="PNG")
        manifest = '<item id="a" href="a.png" media-type="image/png" properties="cover-image"/>'
        book = make_epub(tmp_path / "b.epub", {"a.png": png.getvalue()}, manifest)
        embed_cover_epub(book, NEW)
        assert self._read(book, "OPS/a.png") == NEW
        assert b"image/png" not in self._read(book, "OPS/book.opf")
        assert _epub_cover(book) == NEW

    def test_drawing_is_kept_and_new_cover_is_named(self, tmp_path):
        drawing = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>'
        manifest = '<item id="cover-image" href="cover.svg" media-type="image/svg+xml" properties="cover-image"/>'
        book = make_epub(
            tmp_path / "b.epub", {"cover.svg": drawing}, manifest, metadata='<meta name="cover" content="cover-image"/>',
        )
        embed_cover_epub(book, NEW)
        assert self._read(book, "OPS/cover.svg") == drawing
        assert _epub_cover(book) == NEW

    def test_text_picture_is_kept(self, tmp_path):
        files = {"p1.xhtml": page('<img src="cover.jpg"/>'), "cover.jpg": RED}
        manifest = PAGE_1 + '<item id="cover-image-page" href="cover.jpg" media-type="image/jpeg"/>'
        book = make_epub(tmp_path / "b.epub", files, manifest, SPINE_1)
        embed_cover_epub(book, NEW)
        names = self._names(book)
        assert len(names) == len(set(names))
        assert self._read(book, "OPS/cover.jpg") == RED
        assert _epub_cover(book) == NEW

    # Ловит разбор страницы, который падает на именах тегов, собранных из байтов картинки.
    def test_picture_file_in_reading_order(self, tmp_path):
        manifest = '<item id="p1" href="p1.jpg" media-type="image/jpeg"/>'
        book = make_epub(tmp_path / "b.epub", {"p1.jpg": b"\xff\xd8<a\x01b>x"}, manifest, SPINE_1)
        embed_cover_epub(book, NEW)
        assert _epub_cover(book) == NEW

    # Ловит замену, которая пишет поверх картинки из начала текста или не находит добавленную в прошлый раз обложку.
    def test_second_replacement(self, tmp_path):
        files = {"p1.xhtml": page('<img src="a.jpg"/>'), "a.jpg": RED}
        book = make_epub(tmp_path / "b.epub", files, PAGE_1 + PICTURES, SPINE_1)
        embed_cover_epub(book, BLUE)
        names = self._names(book)
        embed_cover_epub(book, NEW)
        assert self._names(book) == names
        assert self._read(book, "OPS/a.jpg") == RED
        assert _epub_cover(book) == NEW


@pytest.mark.parametrize("namespace", ["", ' xmlns="http://www.gribuser.ru/xml/fictionbook/2.1"'])
class TestFb2OfAnyNamespace:
    def test_all_of_the_metadata_is_read(self, tmp_path, namespace):
        info = "<publish-info><publisher>Издатель</publisher><year>1999</year><isbn>1</isbn></publish-info>"
        more = (
            "<genre>sf</genre><author><first-name>Имя</first-name><last-name>Фамилия</last-name></author>"
            '<annotation><p>Описание</p></annotation><lang>ru</lang><sequence name="Серия" number="2"/>'
        )
        meta = parse_book(str(make_fb2(tmp_path / "b.fb2", "<p>Т</p>", {}, more, namespace, info)), "fb2")
        assert (meta.title, meta.authors, meta.genres) == ("Книга", ["Имя Фамилия"], ["sf"])
        assert (meta.description, meta.language, meta.series, meta.series_number) == ("Описание", "Русский", "Серия", 2)
        assert (meta.publisher, meta.pub_date, meta.isbn) == ("Издатель", "1999", "1")

    def test_new_cover_is_embedded(self, tmp_path, namespace):
        book = make_fb2(tmp_path / "b.fb2", "<p>Т</p>", {}, namespace=namespace)
        embed_cover_fb2(book, NEW)
        assert _fb2_cover(book) == NEW
        assert b"ns0:" not in book.read_bytes()


def test_replace_in_fb2_keeps_text_picture_with_the_same_id(tmp_path):
    book = make_fb2(tmp_path / "b.fb2", '<section><image l:href="#cover"/><p>Т</p></section>', {"cover": RED})
    embed_cover_fb2(book, NEW)
    assert _fb2_cover(book) == NEW
