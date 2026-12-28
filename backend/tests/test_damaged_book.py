"""Повреждённый файл книги: загрузка отказывает с причиной, замена обложки его не трогает."""
import io
import os
import zipfile
from pathlib import Path
from unittest.mock import patch

import pymupdf
import pytest

from app.config import LIBRARY_DIR
from app.parsers import parse_book
from tests._helpers import assert_error, assert_ok
from tests._helpers.books import make_epub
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


def _zip(files: dict[str, str | bytes], broken: str = "") -> bytes:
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
}


def _upload(client, content: bytes, name: str):
    return client.post("/api/upload", files={"file": (name, content, "application/octet-stream")})


@pytest.mark.parametrize(("name", "content"), [
    ("half.fb2", _half("minimal.fb2")),
    ("empty.fb2", b""),
    *((f"{name}.epub", content) for name, content in DAMAGED_EPUBS.items()),
    ("text.pdf", b"not a pdf"),
    ("header-only.pdf", b"%PDF-1.4\nnot a real pdf\n"),
    ("empty.pdf", b""),
])
def test_damaged_book_is_refused(admin_client, name, content):
    before = set(UPLOADS.iterdir())
    assert_error(_upload(admin_client, content, name), 400, message_matches="Файл книги повреждён")
    assert set(UPLOADS.iterdir()) == before


def test_damaged_book_in_zip_is_refused(admin_client):
    archive = _zip({"book.fb2": "<FictionBook>"})
    assert_error(_upload(admin_client, archive, "book.zip"), 400, message_matches="Файл книги повреждён")


def test_damaged_zip_keeps_its_own_text(admin_client):
    archive = _zip({"book.fb2": "<FictionBook/>" + " " * 500}, broken="book.fb2")
    assert_error(_upload(admin_client, archive, "book.zip"), 400, message_matches="Повреждённый ZIP")


def test_pdf_with_password_is_not_damaged(tmp_path):
    path = tmp_path / "locked.pdf"
    with pymupdf.open() as doc:
        doc.new_page()
        doc.save(path, encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw="o", user_pw="u")
    parse_book(str(path), "pdf")


def test_missing_optional_file_is_not_damage(admin_client):
    # Обложка не названа: её ищут по ориентирам оглавления, файла которого в архиве нет, а затем в тексте.
    page = PAGE.replace("<body>", '<body><img src="pic.jpg"/>')
    content = _epub(opf=OPF.replace(' properties="cover-image"', ""), page=page)
    answer = assert_ok(_upload(admin_client, content, "b.epub"))
    assert (answer["metadata"]["title"], bool(answer["coverUrl"])) == ("Книга", True)


@pytest.mark.parametrize(("broken", "has_cover"), [("pic.jpg", False), ("page.xhtml", True)])
def test_damage_outside_the_description_is_not_refused(admin_client, broken, has_cover):
    # Ловит проверку архива целиком при загрузке.
    answer = assert_ok(_upload(admin_client, _epub(broken=broken), "b.epub"))
    assert (answer["metadata"]["title"], bool(answer["coverUrl"])) == ("Книга", has_cover)


def test_failed_cover_search_does_not_refuse_the_book(admin_client, tmp_path):
    book = make_epub(tmp_path / "b.epub", {}, "")
    with patch("app.parsers.epub.EpubCover", side_effect=ValueError("cover")):
        answer = assert_ok(_upload(admin_client, book.read_bytes(), "b.epub"))
    assert (answer["metadata"]["title"], answer["coverUrl"]) == ("Книга", None)


@pytest.mark.parametrize("content", [
    *(pytest.param(content, id=name) for name, content in DAMAGED_EPUBS.items()),
    pytest.param(_epub(broken="page.xhtml"), id="broken-page"),
])
def test_cover_of_a_damaged_book_changes_only_in_the_library(admin_client, content):
    temp_id = assert_ok(_upload(admin_client, _epub(), "b.epub"))["tempId"]
    body = {"tempIds": [temp_id], "coverTempId": temp_id, "metadata": {"title": "Книга", "authors": "А"}}
    book_id = assert_ok(admin_client.post("/api/books/create", json=body))["bookId"]
    book_dir = LIBRARY_DIR / str(book_id)
    (book_dir / "book.epub").write_bytes(content)

    cover = make_jpeg(color="blue")
    chosen = {"file": ("new.jpg", cover, "image/jpeg")}
    assert_ok(admin_client.post(f"/api/books/{book_id}/cover", files=chosen))
    assert_ok(admin_client.put(f"/api/books/{book_id}", json={"commitCover": True}))

    assert {path.name: path.read_bytes() for path in book_dir.iterdir()} == {"book.epub": content, "cover.jpg": cover}
