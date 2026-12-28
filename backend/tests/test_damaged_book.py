"""Повреждённый файл книги: загрузка отказывает с причиной, замена обложки его не трогает."""
import io
import os
import zipfile
from collections.abc import Mapping
from pathlib import Path
from unittest.mock import patch

import pymupdf
import pytest

from app.config import LIBRARY_DIR
from app.parsers import parse_book
from tests._helpers import assert_error, assert_ok
from tests._helpers.books import make_epub, make_fb2, page
from tests._helpers.covers import choose_cover
from tests._helpers.images import make_jpeg

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "books"
UPLOADS = Path(os.environ["DATA_DIR"]) / "uploads"
CONTAINER = (
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
    '<rootfile full-path="book.opf"/></rootfiles></container>'
)
OPF = (
    '<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
    "<dc:title>Книга</dc:title></metadata><manifest>"
    '<item id="page" href="page.xhtml" media-type="application/xhtml+xml"/>'
    '<item id="nav" href="missing-nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
    '<item id="pic" href="pic.jpg" media-type="image/jpeg" properties="cover-image"/>'
    '</manifest><spine><itemref idref="page"/></spine></package>'
)
PAGE = '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>' + "Текст. " * 200 + "</p></body></html>"


def _zip(files: Mapping[str, str | bytes], broken: str = "") -> bytes:
    """Архив; у файла `broken` испорчены сжатые данные, оглавление архива цело."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, content in files.items():
            zf.writestr(name, content)
        start = zf.getinfo(broken).header_offset + 30 + len(broken) if broken else 0
    data = bytearray(buf.getvalue())
    if broken:
        data[start:start + 10] = b"\xff" * 10
    return bytes(data)


def _epub(broken: str = "", **changed: str | None) -> bytes:
    """Книга с обложкой; `changed` — другое содержимое container, opf или page, None — файла нет."""
    files = {
        "META-INF/container.xml": changed.get("container", CONTAINER),
        "book.opf": changed.get("opf", OPF),
        "page.xhtml": changed.get("page", PAGE),
        "pic.jpg": make_jpeg(),
    }
    return _zip({name: content for name, content in files.items() if content is not None}, broken)


def _encrypted() -> bytes:
    """Архив, где описание книги помечено зашифрованным."""
    data = bytearray(_epub())
    # Признак стоит перед именем файла: в самом архиве и в его оглавлении.
    data[data.index(b"book.opf") - 24] |= 1
    data[data.rindex(b"book.opf") - 38] |= 1
    return bytes(data)


def _broken_name(archive: bytes, name: str, *, in_contents: bool) -> bytes:
    """Имя файла испорчено в оглавлении архива или перед самим файлом; признак UTF-8 стоит."""
    raw = name.encode()
    start = archive.rindex(raw) if in_contents else archive.index(raw)
    data = bytearray(archive)
    data[start:start + 1] = b"\xff"
    data[start - (37 if in_contents else 23)] |= 8
    return bytes(data)


def _half(name: str) -> bytes:
    data = (FIXTURES / name).read_bytes()
    return data[:len(data) // 2]


DAMAGED_EPUBS = {
    "half": _half("minimal.epub"),
    "empty": b"",
    "no-container": _epub(container=None),
    "container-without-book": _epub(container="<container/>"),
    "no-opf": _epub(opf=None),
    "broken-opf": _epub(opf="<package>"),
    "no-metadata": _epub(opf=OPF.replace("metadata", "other")),
    "no-manifest": _epub(opf=OPF.replace("manifest", "other")),
    "broken-data": _epub(broken="book.opf"),
    "encrypted": _encrypted(),
    "broken-name-in-contents": _broken_name(_epub(), "book.opf", in_contents=True),
    "broken-name": _broken_name(_epub(), "book.opf", in_contents=False),
}
DAMAGED_FB2 = {
    "half": _half("minimal.fb2"),
    "empty": b"",
    "wrong-encoding": '<?xml version="1.0" encoding="utf-8"?><FictionBook>Ёлка</FictionBook>'.encode("cp1251"),
}


def _upload(client, content: bytes, name: str):
    return client.post("/api/upload", files={"file": (name, content, "application/octet-stream")})


@pytest.mark.parametrize(("name", "content"), [
    *((f"{name}.fb2", content) for name, content in DAMAGED_FB2.items()),
    *((f"{name}.epub", content) for name, content in DAMAGED_EPUBS.items()),
    ("text.pdf", b"not a pdf"),
    ("header-only.pdf", b"%PDF-1.4\nnot a real pdf\n"),
    ("empty.pdf", b""),
], ids=lambda value: value if isinstance(value, str) else "")
def test_damaged_book_is_refused(admin_client, name, content):
    before = set(UPLOADS.iterdir())
    assert_error(_upload(admin_client, content, name), 400, message_matches="Файл книги повреждён")
    assert set(UPLOADS.iterdir()) == before


def test_fb2_with_a_large_picture_is_whole(admin_client, tmp_path):
    """Вложение длиннее 10 млн знаков: предел у книги один, общий размер файла."""
    picture = make_jpeg() + bytes(9 * 1024 * 1024)
    book = make_fb2(tmp_path / "b.fb2", "<p>Текст</p>", {"a.jpg": picture}, '<coverpage><image l:href="#a.jpg"/></coverpage>')
    uploaded = assert_ok(_upload(admin_client, book.read_bytes(), "b.fb2"))
    assert admin_client.get(uploaded["coverUrl"]).content == picture

    book_id = _create(admin_client, uploaded["tempId"])
    _replace_cover(admin_client, book_id, make_jpeg(color="blue"))
    cover = parse_book(str(LIBRARY_DIR / str(book_id) / "book.fb2"), "fb2").cover
    assert cover is not None and cover.data == make_jpeg(color="blue")


def _avalanche() -> str:
    """Шесть сущностей, каждая вдесятеро больше прежней: вместе миллион раз по десять знаков."""
    entities = '<!ENTITY a0 "xxxxxxxxxx">' + "".join(
        f'<!ENTITY a{n} "{f"&a{n - 1};" * 10}">' for n in range(1, 7)
    )
    return f"<!DOCTYPE FictionBook [{entities}]>"


@pytest.mark.parametrize("content", [
    f'{_avalanche()}<FictionBook a="&a6;"/>',
    f"{_avalanche()}<FictionBook>&a6;</FictionBook>",
    "<a>" * 100_000 + "</a>" * 100_000,
], ids=["лавина в атрибуте", "лавина в тексте", "вложенность"])
def test_harmful_fb2_is_refused(admin_client, content):
    # Зелёный и до правки; ловит отключение защиты вместе с пределом длины текста.
    assert_error(_upload(admin_client, content.encode(), "b.fb2"), 400, message_matches="Файл книги повреждён")


@pytest.mark.parametrize("title", ["&file;", '<x a="&file;"/>'], ids=["текст", "атрибут"])
def test_fb2_does_not_read_files_of_the_server(admin_client, tmp_path, title):
    # Зелёный и до правки; ловит разбор, подставляющий внешние сущности.
    secret = tmp_path / "secret.txt"
    secret.write_text("секрет")
    content = (
        f'<!DOCTYPE FictionBook [<!ENTITY file SYSTEM "{secret.as_uri()}">]><FictionBook><description><title-info>'
        f"<book-title>Книга{title}</book-title></title-info></description></FictionBook>"
    )
    answer = _upload(admin_client, content.encode(), "b.fb2")
    assert "секрет" not in answer.text


def test_damaged_book_in_zip_is_refused(admin_client):
    archive = _zip({"book.fb2": "<FictionBook>"})
    assert_error(_upload(admin_client, archive, "book.zip"), 400, message_matches="Файл книги повреждён")


_BOOK_IN_ZIP = {"book.fb2": "<FictionBook/>" + " " * 500}


@pytest.mark.parametrize("archive", [
    pytest.param(_zip(_BOOK_IN_ZIP, broken="book.fb2"), id="данные"),
    pytest.param(_broken_name(_zip(_BOOK_IN_ZIP), "book.fb2", in_contents=True), id="имя в оглавлении"),
    pytest.param(_broken_name(_zip(_BOOK_IN_ZIP), "book.fb2", in_contents=False), id="имя перед файлом"),
])
def test_damaged_zip_keeps_its_own_text(admin_client, archive):
    assert_error(_upload(admin_client, archive, "book.zip"), 400, message_matches="Повреждённый ZIP")


def test_zip_with_names_in_cp866_is_read(admin_client):
    # Так пишут русские имена старые архиваторы, без признака UTF-8. Ловит чтение имён только как UTF-8.
    archive = _zip({"kniga.fb2": (FIXTURES / "minimal.fb2").read_bytes()})
    archive = archive.replace(b"kniga", "книга".encode("cp866"))
    assert assert_ok(_upload(admin_client, archive, "b.zip"))["format"] == "FB2"


@pytest.mark.parametrize("ext", ["fb2", "epub", "pdf"])
def test_failed_reading_from_disk_is_not_damage(tmp_path, ext):
    with pytest.raises(OSError):
        parse_book(str(tmp_path), ext)


def test_pdf_with_password_is_not_damaged(tmp_path):
    path = tmp_path / "locked.pdf"
    with pymupdf.open() as doc:
        doc.new_page()
        doc.save(path, encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw="o", user_pw="u")
    parse_book(str(path), "pdf")


def test_missing_optional_file_is_not_damage(admin_client):
    # Обложка не названа: её ищут по ориентирам оглавления, файла которого в архиве нет, а затем в тексте.
    content = _epub(
        opf=OPF.replace(' properties="cover-image"', ""),
        page=PAGE.replace("<body>", '<body><img src="pic.jpg"/>'),
    )
    answer = assert_ok(_upload(admin_client, content, "b.epub"))
    assert (answer["metadata"]["title"], bool(answer["coverUrl"])) == ("Книга", True)


@pytest.mark.parametrize(("broken", "has_cover"), [("pic.jpg", False), ("page.xhtml", True)])
def test_damage_outside_the_description_is_not_refused(admin_client, broken, has_cover):
    # Ловит проверку архива целиком при загрузке.
    answer = assert_ok(_upload(admin_client, _epub(broken=broken), "b.epub"))
    assert (answer["metadata"]["title"], bool(answer["coverUrl"])) == ("Книга", has_cover)


def _replace_cover(client, book_id: int, cover: bytes) -> None:
    assert_ok(client.put(f"/api/books/{book_id}", json={"coverTempId": choose_cover(client, book_id, cover)}))


def _create(client, temp_id: str) -> int:
    body = {"tempIds": [temp_id], "coverTempId": None, "metadata": {"title": "Книга", "authors": "А"}}
    return assert_ok(client.post("/api/books/create", json=body))["bookId"]


def test_failed_cover_search_does_not_refuse_the_book(admin_client, tmp_path):
    book = make_epub(tmp_path / "b.epub", {}, "").read_bytes()
    with patch("app.covers.epub.choose", side_effect=ValueError("cover")):
        answer = assert_ok(_upload(admin_client, book, "b.epub"))
        assert (answer["metadata"]["title"], answer["coverUrl"]) == ("Книга", None)
        book_id = _create(admin_client, answer["tempId"])
        _replace_cover(admin_client, book_id, make_jpeg(color="blue"))
    cover = parse_book(str(LIBRARY_DIR / str(book_id) / "book.epub"), "epub").cover
    assert cover is not None and cover.data == make_jpeg(color="blue")


@pytest.mark.parametrize("empty", ["nav.xhtml", "page.xhtml"])
def test_empty_page_does_not_hinder_the_cover(admin_client, tmp_path, empty):
    pages = {"nav.xhtml": page("<nav/>"), "page.xhtml": page("<p>Текст</p>"), empty: b""}
    manifest = (
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
        '<item id="page" href="page.xhtml" media-type="application/xhtml+xml"/>'
    )
    book = make_epub(tmp_path / "b.epub", pages, manifest, '<itemref idref="page"/>').read_bytes()
    book_id = _create(admin_client, assert_ok(_upload(admin_client, book, "b.epub"))["tempId"])
    _replace_cover(admin_client, book_id, make_jpeg(color="blue"))
    cover = parse_book(str(LIBRARY_DIR / str(book_id) / "book.epub"), "epub").cover
    assert cover is not None and cover.data == make_jpeg(color="blue")


@pytest.mark.parametrize(("ext", "content"), [
    *(pytest.param("epub", content, id=f"epub-{name}") for name, content in DAMAGED_EPUBS.items()),
    pytest.param("epub", _epub(broken="page.xhtml"), id="epub-broken-page"),
    *(pytest.param("fb2", content, id=f"fb2-{name}") for name, content in DAMAGED_FB2.items()),
])
def test_cover_of_a_damaged_book_changes_only_in_the_library(admin_client, ext, content):
    whole = _epub() if ext == "epub" else (FIXTURES / "with-cover.fb2").read_bytes()
    temp_id = assert_ok(_upload(admin_client, whole, f"b.{ext}"))["tempId"]
    body = {"tempIds": [temp_id], "coverTempId": temp_id, "metadata": {"title": "Книга", "authors": "А"}}
    book_id = assert_ok(admin_client.post("/api/books/create", json=body))["bookId"]
    book_dir = LIBRARY_DIR / str(book_id)
    (book_dir / f"book.{ext}").write_bytes(content)

    cover = make_jpeg(color="blue")
    _replace_cover(admin_client, book_id, cover)

    files = {path.name: path.read_bytes() for path in book_dir.iterdir()}
    assert files == {f"book.{ext}": content, "cover.jpg": cover}
