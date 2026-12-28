"""Сохранение загруженной книги одним запросом: все файлы, обложка и сведения вместе или ничего."""
import os
from pathlib import Path
from unittest.mock import patch

import pytest
from starlette.testclient import TestClient

from tests._helpers import assert_error, assert_ok, count_rows
from tests._helpers.books import make_epub, make_fb2
from tests._helpers.images import make_jpeg

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "books"
COVER = make_jpeg(color="blue")
DATA = Path(os.environ["DATA_DIR"])
METADATA = {"title": "Новая книга", "authors": "Автор"}


def _upload(client, path: Path) -> dict:
    with open(path, "rb") as f:
        return assert_ok(client.post("/api/upload", files={"file": (path.name, f, "application/octet-stream")}))


def _epub_with_cover(tmp_path) -> Path:
    manifest = '<item id="a" href="a.jpg" media-type="image/jpeg" properties="cover-image"/>'
    return make_epub(tmp_path / "cover.epub", {"a.jpg": COVER}, manifest)


def _epub_without_cover(tmp_path) -> Path:
    return make_epub(tmp_path / "bare.epub", {}, "")


def _fb2(tmp_path) -> Path:
    return make_fb2(tmp_path / "plain.fb2", "<section><p>Текст</p></section>", {})


def _formats(client, book_id: int) -> list[str]:
    return sorted(f["format"] for f in assert_ok(client.get(f"/api/books/{book_id}"))["files"])


def _temp_files(*temp_ids: str) -> list[str]:
    return [f.name for f in (DATA / "uploads").iterdir() if f.name.startswith(temp_ids)]


def test_book_is_saved_with_all_files_and_cover_of_the_second(admin_client, tmp_path):
    fb2, epub = _upload(admin_client, _fb2(tmp_path)), _upload(admin_client, _epub_with_cover(tmp_path))
    assert fb2["coverUrl"] is None
    assert admin_client.get(epub["coverUrl"]).content == COVER

    book_id = assert_ok(admin_client.post("/api/books/create", json={
        "tempIds": [fb2["tempId"], epub["tempId"]], "coverTempId": epub["tempId"], "metadata": METADATA,
    }))["bookId"]

    assert _formats(admin_client, book_id) == ["EPUB", "FB2"]
    assert admin_client.get(f"/api/covers/{book_id}?full=1").content == COVER
    assert _temp_files(fb2["tempId"], epub["tempId"]) == []


def test_failed_save_leaves_nothing_and_can_be_repeated(admin_client, db_test, tmp_path):
    from app.main import app

    fb2, epub = _upload(admin_client, _fb2(tmp_path)), _upload(admin_client, _epub_with_cover(tmp_path))
    body = {"tempIds": [fb2["tempId"], epub["tempId"]], "coverTempId": epub["tempId"], "metadata": METADATA}
    no_raise = TestClient(app, raise_server_exceptions=False, cookies=admin_client.cookies)
    no_raise.headers.update({"X-Requested-With": "XMLHttpRequest"})
    folders = sorted((DATA / "library").iterdir())

    with patch("app.services.cover_service.update_cover_path", side_effect=OSError("disk full")):
        assert_error(no_raise.post("/api/books/create", json=body), 500)

    assert count_rows(db_test, "books", "title = ?", (METADATA["title"],)) == 0
    assert sorted((DATA / "library").iterdir()) == folders

    book_id = assert_ok(admin_client.post("/api/books/create", json=body))["bookId"]
    assert _formats(admin_client, book_id) == ["EPUB", "FB2"]
    assert admin_client.get(f"/api/covers/{book_id}?full=1").content == COVER


def test_expired_file_is_explained(admin_client):
    body = {"tempIds": ["gone1234"], "coverTempId": None, "metadata": METADATA}
    assert_error(admin_client.post("/api/books/create", json=body), 400, message_matches="загрузите его заново")


@pytest.mark.parametrize("address", ["/api/books/1/add-format", "/api/books/create"])
def test_two_files_of_one_format_are_not_called_existing(admin_client, tmp_path, address):
    epub = _epub_with_cover(tmp_path)
    body: dict = {"tempIds": [_upload(admin_client, epub)["tempId"], _upload(admin_client, epub)["tempId"]]}
    if address.endswith("create"):
        body["metadata"] = METADATA
    assert_error(admin_client.post(address, json=body), 409, message_matches="несколько файлов формата EPUB")


def test_new_format_is_added_and_existing_one_skipped(admin_client, tmp_path):
    fb2, epub = _upload(admin_client, _fb2(tmp_path)), _upload(admin_client, _epub_with_cover(tmp_path))
    result = assert_ok(admin_client.post("/api/books/1/add-format", json={
        "tempIds": [fb2["tempId"], epub["tempId"]], "coverTempId": epub["tempId"],
    }))
    assert (result["added"], result["skipped"]) == (["EPUB"], ["FB2"])
    assert _formats(admin_client, 1) == ["EPUB", "FB2"]
    assert _temp_files(fb2["tempId"], epub["tempId"]) == []


def test_nothing_to_add_is_refused(admin_client, tmp_path):
    fb2 = _upload(admin_client, _fb2(tmp_path))
    resp = admin_client.post("/api/books/1/add-format", json={"tempIds": [fb2["tempId"]], "coverTempId": None})
    # Удалять на странице загрузки нечего, поэтому подсказки из правки здесь нет.
    assert (resp.status_code, resp.json()["detail"]) == (409, "Формат FB2 уже есть")


def test_added_file_gives_cover_to_a_book_without_one(admin_client, captured_domain_events, tmp_path):
    epub = _upload(admin_client, _epub_with_cover(tmp_path))
    assert_ok(admin_client.post("/api/books/1/add-format", json={
        "tempIds": [epub["tempId"]], "coverTempId": epub["tempId"],
    }))
    assert admin_client.get("/api/covers/1?full=1").content == COVER

    payload = captured_domain_events[0]["event"]["payload"]
    assert payload["changedFields"] == ["files", "coverPath"]
    book = assert_ok(admin_client.get("/api/books/1"))["book"]
    assert payload["book"]["coverPath"] == payload["detail"]["book"]["coverPath"] == book["coverPath"]


@pytest.mark.parametrize("address", ["/api/books/1/add-format", "/api/books/create"])
def test_file_that_gave_only_the_cover_is_forgotten_too(admin_client, tmp_path, address):
    """Два файла одного формата, обложка есть только у второго: в книгу идёт первый, обложка — из второго."""
    kept = _upload(admin_client, _epub_without_cover(tmp_path))
    cover = _upload(admin_client, _epub_with_cover(tmp_path))
    body: dict = {"tempIds": [kept["tempId"]], "coverTempId": cover["tempId"]}
    if address.endswith("create"):
        body["metadata"] = METADATA
    book_id = assert_ok(admin_client.post(address, json=body)).get("bookId", 1)
    assert admin_client.get(f"/api/covers/{book_id}?full=1").content == COVER
    assert _temp_files(kept["tempId"], cover["tempId"]) == []


def test_added_file_does_not_replace_the_cover(admin_client, tmp_path):
    before = admin_client.get("/api/covers/2?full=1").content
    epub = _upload(admin_client, _epub_with_cover(tmp_path))
    assert_ok(admin_client.post("/api/books/2/add-format", json={
        "tempIds": [epub["tempId"]], "coverTempId": epub["tempId"],
    }))
    assert admin_client.get("/api/covers/2?full=1").content == before


def test_similar_book_comes_with_its_cover(admin_client):
    with_cover = _upload(admin_client, FIXTURES / "with-cover.fb2")["duplicate"]
    assert with_cover["id"] == 2
    assert admin_client.get(with_cover["coverUrl"]).status_code == 200

    without = _upload(admin_client, FIXTURES / "duplicate.fb2")["duplicate"]
    assert (without["id"], without["coverUrl"]) == (1, None)


def test_book_without_cover_in_the_database_has_none(admin_client, db_test, tmp_path):
    # Ловит возврат к поиску обложки на диске: у OPDS и загрузки ответ должен быть один, из `books.cover_path`.
    db_test.execute("UPDATE books SET cover_path = NULL WHERE id = 2")
    db_test.commit()
    assert _upload(admin_client, FIXTURES / "with-cover.fb2")["duplicate"]["coverUrl"] is None

    epub = _upload(admin_client, _epub_with_cover(tmp_path))
    assert_ok(admin_client.post("/api/books/2/add-format", json={
        "tempIds": [epub["tempId"]], "coverTempId": epub["tempId"],
    }))
    assert admin_client.get("/api/covers/2?full=1").content == COVER
