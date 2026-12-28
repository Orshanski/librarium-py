"""Файл книги для правки: приём тот же, что на странице загрузки, сведений о книге никто не ищет."""
import io
import json
import zipfile
from pathlib import Path
from unittest.mock import MagicMock, patch

import pymupdf
import pytest

from app.config import UPLOADS_DIR
from tests._helpers import assert_error, assert_ok

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "books"
UPLOADS = Path(UPLOADS_DIR)
ANSWER = json.dumps({
    "title": "Книга", "authors": [], "publisher": "", "year": "", "isbn": "", "annotation": "", "genres": [], "cover_url": "",
})


def _pdf() -> bytes:
    with pymupdf.open() as doc:
        doc.new_page().draw_rect((0, 0, 400, 400), fill=(1, 0, 0))
        return doc.tobytes()


def _zip(files: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, content in files.items():
            zf.writestr(name, content)
    return buf.getvalue()


def _send(client, name: str, content: bytes, address: str = "/api/uploads"):
    return client.post(address, files={"file": (name, content, "application/octet-stream")})


# Случаи `/api/upload` здесь и ниже зелёные и до правки: ловят перенос, потерявший у страницы загрузки
# распознавание, общие проверки или уборку временного файла.
@pytest.mark.parametrize(("address", "asked"), [("/api/uploads", 0), ("/api/upload", 1)])
def test_only_upload_page_asks_the_model_about_a_pdf(admin_client, address, asked):
    with patch("app.enrichers.pdf_llm.ANTHROPIC_API_KEY", "test-key"), \
         patch("app.enrichers.pdf_llm.anthropic.Anthropic") as client:
        create = client.return_value.messages.create
        create.return_value = MagicMock(content=[MagicMock(type="text", text=ANSWER)])
        assert_ok(_send(admin_client, "a.pdf", _pdf(), address))
    assert create.call_count == asked


@pytest.mark.parametrize(("name", "content", "code"), [
    pytest.param("a.pdf", _pdf(), "PDF", id="PDF"),
    pytest.param("a.zip", _zip({"a.pdf": _pdf()}), "PDF", id="PDF в архиве"),
    pytest.param("a.fb2", (FIXTURES / "with-cover.fb2").read_bytes(), "FB2", id="FB2 с обложкой"),
])
def test_answer_is_the_file_and_its_format(admin_client, name, content, code):
    before = set(UPLOADS.iterdir())
    answer = assert_ok(_send(admin_client, name, content))
    assert set(answer) == {"tempId", "format"}
    assert answer["format"] == code
    # Временной обложки рядом нет.
    assert len(set(UPLOADS.iterdir()) - before) == 1


def test_uploaded_file_is_added_by_editing_the_book(admin_client):
    temp_id = assert_ok(_send(admin_client, "a.pdf", _pdf()))["tempId"]
    assert_ok(admin_client.put("/api/books/1", json={"addFormats": [temp_id]}))
    files = assert_ok(admin_client.get("/api/books/1"))["files"]
    assert {f["format"] for f in files} == {"FB2", "PDF"}


@pytest.mark.parametrize(("name", "content", "reason"), [
    pytest.param("a.pdf", b"%PDF-1.4\nnot a real pdf\n", "Файл книги повреждён", id="повреждённый PDF"),
    pytest.param("a.fb2", b"<FictionBook>", "Файл книги повреждён", id="повреждённый FB2"),
    pytest.param("a.zip", b"not a zip", "Повреждённый ZIP", id="повреждённый ZIP"),
    pytest.param("a.zip", _zip({"a.txt": b""}), "ZIP не содержит книг, нужен FB2, EPUB или PDF", id="ZIP без книги"),
    pytest.param("a.txt", b"", "Формат файла не поддерживается, нужен FB2, EPUB, PDF или ZIP", id="вид файла"),
    pytest.param(
        "a.fb2", b"x" * (200 * 1024), "Файл слишком большой: 200 КБ, можно не больше 100 КБ", id="размер",
    ),
])
@pytest.mark.parametrize("address", ["/api/uploads", "/api/upload"])
def test_refusals_are_the_same_as_on_upload_page(admin_client, address, name, content, reason):
    before = set(UPLOADS.iterdir())
    with patch("app.config.MAX_BOOK_SIZE", 100 * 1024):
        assert_error(_send(admin_client, name, content, address), 400, message_matches=reason)
    assert set(UPLOADS.iterdir()) == before


def test_without_login_is_401(anon_client):
    assert_error(_send(anon_client, "a.fb2", (FIXTURES / "minimal.fb2").read_bytes()), 401)


def test_reader_is_403(reader_client):
    assert_error(_send(reader_client, "a.fb2", (FIXTURES / "minimal.fb2").read_bytes()), 403)
