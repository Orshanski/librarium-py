"""Tests for SPA fallback routing in main.py."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import main


@pytest.fixture()
def spa_client(tmp_path, monkeypatch):
    # Приложение своё: в app.main путь подключён, только если сайт собран, а в CI тесты идут без сборки.
    (tmp_path / "index.html").write_text("<html><body>SPA</body></html>")
    (tmp_path / "sw.js").write_text("// sw")
    (tmp_path / "version.txt").write_text("7")
    (tmp_path / "pdfjs").mkdir()
    (tmp_path / "pdfjs" / "pdf.mjs").write_text("// pdf")
    monkeypatch.setattr(main, "FRONTEND_DIST", tmp_path)

    test_app = FastAPI()
    test_app.get("/{path:path}")(main.spa_fallback)
    return TestClient(test_app)


@pytest.mark.parametrize("path, body", [
    ("/", "<html><body>SPA</body></html>"),
    ("/book/999", "<html><body>SPA</body></html>"),
    ("/foo/bar", "<html><body>SPA</body></html>"),
    ("/sw.js", "// sw"),
    ("/version.txt", "7"),
    ("/pdfjs/pdf.mjs", "// pdf"),
])
def test_serves_site_file_or_index_and_forbids_storing(spa_client, path, body):
    """Имена этих файлов постоянны: сохранённая копия пережила бы выкладку."""
    resp = spa_client.get(path)
    assert resp.status_code == 200
    assert resp.text == body
    assert resp.headers["cache-control"] == "no-store"
