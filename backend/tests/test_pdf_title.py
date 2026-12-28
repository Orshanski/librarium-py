"""Название PDF, о котором ничего не узнали, — имя присланного файла."""
import io
import json
import zipfile
from unittest.mock import MagicMock, patch

import pymupdf
import pytest

from tests._helpers import assert_ok

NOT_FOUND = json.dumps({
    "title": "", "authors": [], "publisher": "", "year": "", "isbn": "", "annotation": "", "genres": [], "cover_url": "",
})


def _pdf() -> bytes:
    with pymupdf.open() as doc:
        doc.new_page()
        return doc.tobytes()


def _in_zip(name: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(name, _pdf())
    return buf.getvalue()


@pytest.mark.parametrize("model", [
    pytest.param(None, id="ключа нет"),
    pytest.param({"side_effect": Exception("API down")}, id="модель не ответила"),
    pytest.param(
        {"return_value": MagicMock(content=[MagicMock(type="text", text=NOT_FOUND)])}, id="модель книгу не нашла",
    ),
])
@pytest.mark.parametrize(("name", "content", "title"), [
    pytest.param("Война и мир. Том 1.pdf", _pdf(), "Война и мир. Том 1", id="файл"),
    pytest.param("scan.zip", _in_zip("Книги/Анна Каренина.pdf"), "Анна Каренина", id="в архиве"),
])
def test_unknown_pdf_is_called_by_its_file(admin_client, model, name, content, title):
    with patch("app.enrichers.pdf_llm.ANTHROPIC_API_KEY", "test-key" if model else ""), \
         patch("app.enrichers.pdf_llm.anthropic.Anthropic") as client:
        client.return_value.messages.create = MagicMock(**(model or {}))
        answer = assert_ok(admin_client.post("/api/upload", files={"file": (name, content, "application/pdf")}))
    assert answer["metadata"]["title"] == title
