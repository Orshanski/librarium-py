"""Повреждённый файл книги: загрузка называет причину и ничего за собой не оставляет."""
import io
import os
import zipfile
from pathlib import Path
from unittest.mock import patch

import pymupdf
import pytest

from app.parsers import parse_book
from tests._helpers import assert_error, assert_ok
from tests._helpers.books import make_epub

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "books"
UPLOADS = Path(os.environ["DATA_DIR"]) / "uploads"
CONTAINER = (
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>'
    '<rootfile full-path="book.opf"/></rootfiles></container>'
)


def _zip(**files: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, content in files.items():
            zf.writestr({"container": "META-INF/container.xml", "opf": "book.opf"}.get(name, name), content)
    return buf.getvalue()


def _half(name: str) -> bytes:
    data = (FIXTURES / name).read_bytes()
    return data[:len(data) // 2]


def _epub_with_broken_page() -> bytes:
    """Оглавление архива цело, а сжатые данные описания книги испорчены."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("META-INF/container.xml", CONTAINER)
        zf.writestr("book.opf", "<package>" + "описание " * 200 + "</package>")
        start = zf.getinfo("book.opf").header_offset + 30 + len("book.opf")
    data = bytearray(buf.getvalue())
    data[start:start + 10] = b"\xff" * 10
    return bytes(data)


def _upload(client, content: bytes, name: str):
    return client.post("/api/upload", files={"file": (name, content, "application/octet-stream")})


@pytest.mark.parametrize(("name", "content"), [
    ("half.fb2", _half("minimal.fb2")),
    ("empty.fb2", b""),
    ("half.epub", _half("minimal.epub")),
    ("empty.epub", b""),
    ("no-container.epub", _zip(page="text")),
    ("no-opf.epub", _zip(container=CONTAINER)),
    ("broken-opf.epub", _zip(container=CONTAINER, opf="<package>")),
    ("no-metadata.epub", _zip(container=CONTAINER, opf="<package/>")),
    ("broken-data.epub", _epub_with_broken_page()),
    ("text.pdf", b"not a pdf"),
    ("header-only.pdf", b"%PDF-1.4\nnot a real pdf\n"),
    ("empty.pdf", b""),
])
def test_damaged_book_is_refused(admin_client, name, content):
    before = set(UPLOADS.iterdir())
    assert_error(_upload(admin_client, content, name), 400, message_matches="Файл книги повреждён")
    assert set(UPLOADS.iterdir()) == before


def test_damaged_book_in_zip_is_refused(admin_client):
    archive = _zip(**{"book.fb2": "<FictionBook>"})
    assert_error(_upload(admin_client, archive, "book.zip"), 400, message_matches="Файл книги повреждён")


def test_pdf_with_password_is_not_damaged(tmp_path):
    path = tmp_path / "locked.pdf"
    with pymupdf.open() as doc:
        doc.new_page()
        doc.save(path, encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw="o", user_pw="u")
    assert parse_book(str(path), "pdf").title == "locked"


def test_failed_cover_search_does_not_refuse_the_book(admin_client, tmp_path):
    book = make_epub(tmp_path / "b.epub", {}, "")
    with patch("app.parsers.epub.EpubCover", side_effect=ValueError("cover")):
        answer = assert_ok(_upload(admin_client, book.read_bytes(), "b.epub"))
    assert (answer["metadata"]["title"], answer["coverUrl"]) == ("Книга", None)
