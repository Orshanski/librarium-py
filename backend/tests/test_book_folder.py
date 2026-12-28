"""Папка книги меняется вместе с базой: всё или ничего."""
import os
import sqlite3
import sys
from io import BytesIO
from pathlib import Path

import pytest
from starlette.testclient import TestClient

from app import cover_embedder
from app.exceptions import BadInputError
from app.parsers import parse_book
from app.services import book_folder
from app.services.book_folder import change_folder
from tests._helpers import assert_not_found, assert_ok, connect_test_db, fetch_all
from tests._helpers.images import make_jpeg, make_png

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "books"
DATA = Path(os.environ["DATA_DIR"])
LIBRARY = DATA / "library"


@pytest.fixture
def no_raise(admin_client):
    from app.main import app
    client = TestClient(app, raise_server_exceptions=False, cookies=admin_client.cookies)
    client.headers.update({"X-Requested-With": "XMLHttpRequest"})
    return client


def _upload(client, filename: str) -> str:
    with open(FIXTURES / filename, "rb") as f:
        return assert_ok(client.post("/api/upload", files={"file": (filename, f)}))["tempId"]


def _choose_cover(client, book_id: int, picture: bytes) -> None:
    assert_ok(client.post(f"/api/books/{book_id}/cover", files={"file": ("cover", BytesIO(picture), "image/png")}))


def _files(folder: Path) -> dict[str, bytes]:
    return {str(p.relative_to(folder)): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


def _state(db) -> tuple:
    return (
        _files(LIBRARY), _files(DATA / "uploads"),
        [tuple(row) for row in fetch_all(db, "SELECT id, title, cover_path FROM books ORDER BY id")],
        [tuple(row) for row in fetch_all(db, "SELECT book_id, format, file_size FROM book_files ORDER BY id")],
    )


def _fail(error: Exception):
    def fail(*_args, **_kwargs):
        raise error
    return fail


# Где срывается запрос: что подменить и чем ответить.
FAILURES = {
    "cover": ("app.services.cover_service.update_cover_path", RuntimeError("нет записи")),
    "metadata": ("app.services.book_service.dal.update_book", RuntimeError("нет записи")),
    "event": ("app.services.book_service._book_updated_payload", RuntimeError("нет события")),
    "commit": ("app.database._Connection.commit", sqlite3.OperationalError("database is locked")),
}


class TestUpdateIsAllOrNothing:
    def _body(self, client) -> dict:
        body = {
            "title": "Новое название",
            "deleteFormats": ["FB2"],
            "addFormats": [_upload(client, "with-cover.fb2"), _upload(client, "minimal.epub")],
            "commitCover": True,
        }
        _choose_cover(client, 2, make_png())
        return body

    def _assert_applied(self, client, body, db) -> None:
        assert_ok(client.put("/api/books/2", json=body))
        assert sorted(_files(LIBRARY / "2")) == ["book.epub", "book.fb2", "cover.png"]
        for ext in ("epub", "fb2"):
            assert parse_book(str(LIBRARY / "2" / f"book.{ext}"), ext).cover is not None
        assert _files(DATA / "uploads") == {}
        assert fetch_all(db, "SELECT title FROM books WHERE id = 2")[0][0] == "Новое название"

    @pytest.mark.parametrize("stage", FAILURES)
    def test_failure_leaves_everything_as_it_was(self, admin_client, no_raise, db_test, monkeypatch, stage):
        body = self._body(admin_client)
        before = _state(db_test)
        target, error = FAILURES[stage]
        with monkeypatch.context() as patched:
            patched.setattr(target, _fail(error))
            assert no_raise.put("/api/books/2", json=body).status_code == 500
        assert _state(db_test) == before
        self._assert_applied(admin_client, body, db_test)

    def test_failure_while_embedding(self, admin_client, no_raise, db_test, monkeypatch):
        body = self._body(admin_client)
        before = _state(db_test)
        with monkeypatch.context() as patched:
            patched.setitem(cover_embedder.EMBEDDERS, "fb2", _fail(AttributeError("ошибка в программе")))
            assert no_raise.put("/api/books/2", json=body).status_code == 500
        assert _state(db_test) == before
        self._assert_applied(admin_client, body, db_test)

    def test_deleted_format_stays_when_commit_fails(self, admin_client, no_raise, db_test, monkeypatch):
        before = _state(db_test)
        with monkeypatch.context() as patched:
            patched.setattr(*(FAILURES["commit"][0], _fail(FAILURES["commit"][1])))
            assert no_raise.put("/api/books/2", json={"deleteFormats": ["FB2"]}).status_code == 500
        assert _state(db_test) == before


@pytest.mark.parametrize("path, extra", [
    ("/api/books/create", {"metadata": {"title": "Книга", "authors": ""}}),
    ("/api/books/1/add-format", {}),
], ids=["create", "add-format"])
def test_uploaded_files_are_taken_back_when_commit_fails(
    admin_client, no_raise, db_test, monkeypatch, path, extra,
):
    temp_id = _upload(admin_client, "minimal.epub")
    before = _state(db_test)
    folders = sorted(LIBRARY.iterdir())
    target, error = FAILURES["commit"]
    with monkeypatch.context() as patched:
        patched.setattr(target, _fail(error))
        response = no_raise.post(path, json={"tempIds": [temp_id], "coverTempId": temp_id, **extra})
    assert response.status_code == 500
    assert _state(db_test) == before
    assert sorted(LIBRARY.iterdir()) == folders


@pytest.mark.parametrize("method, path, extra, event", [
    ("POST", "/api/books/create", {"metadata": {"title": "Книга", "authors": ""}}, "bookCreated"),
    ("POST", "/api/books/1/add-format", {}, "bookUpdated"),
    ("PUT", "/api/books/1", {}, "bookUpdated"),
], ids=["create", "add-format", "update"])
def test_answer_goes_after_the_commit(admin_client, captured_domain_events, method, path, extra, event):
    """К началу ответа новый файл виден в базе другому соединению, а событие о книге ушло один раз."""
    from app.main import app

    seen = []

    async def watched(scope, receive, send):
        async def watch(message):
            if message["type"] == "http.response.start":
                db = connect_test_db()
                saved = fetch_all(db, "SELECT count(*) FROM book_files WHERE format = 'EPUB'")[0][0]
                db.close()
                seen.append((saved, [published["event"]["type"] for published in captured_domain_events]))
            await send(message)
        await app(scope, receive, watch)

    temp_id = _upload(admin_client, "minimal.epub")
    db = connect_test_db()
    before = fetch_all(db, "SELECT count(*) FROM book_files WHERE format = 'EPUB'")[0][0]
    db.close()
    files = {"addFormats": [temp_id]} if method == "PUT" else {"tempIds": [temp_id]}
    client = TestClient(watched, cookies=admin_client.cookies, headers=dict(admin_client.headers))
    assert_ok(client.request(method, path, json={**files, **extra}))
    assert seen == [(before + 1, [event])]
    assert len(captured_domain_events) == 1


class TestDatabaseKnowsWhereTheFileIs:
    """Путь файла в базе отличается от того, под которым книга кладёт новый файл."""
    PATH = "data/library/2/renamed.fb2"
    FILE = LIBRARY / "2" / "renamed.fb2"

    @pytest.fixture(autouse=True)
    def renamed(self, admin_client, db_test):
        (LIBRARY / "2" / "book.fb2").unlink()
        self.FILE.write_bytes((FIXTURES / "with-cover.fb2").read_bytes())
        db_test.execute("UPDATE book_files SET file_path = ? WHERE book_id = 2 AND format = 'FB2'", (self.PATH,))
        db_test.commit()

    def _path(self, db) -> str:
        return fetch_all(db, "SELECT file_path FROM book_files WHERE book_id = 2 AND format = 'FB2'")[0][0]

    def test_new_cover_is_in_the_downloaded_file(self, admin_client, db_test, tmp_path):
        picture = make_jpeg(color="orange")
        _choose_cover(admin_client, 2, picture)
        assert_ok(admin_client.put("/api/books/2", json={"commitCover": True}))

        downloaded = tmp_path / "downloaded.fb2"
        downloaded.write_bytes(admin_client.get("/api/books/2/download?format=FB2").content)
        cover = parse_book(str(downloaded), "fb2").cover
        assert cover is not None and cover.data == picture
        size = fetch_all(db_test, "SELECT file_size FROM book_files WHERE book_id = 2 AND format = 'FB2'")[0][0]
        assert size == downloaded.stat().st_size
        assert [name for name in _files(LIBRARY / "2") if name.endswith(".fb2")] == [Path(self._path(db_test)).name]

    def test_deleted_format_leaves_the_disk(self, admin_client):
        assert_ok(admin_client.put("/api/books/2", json={"deleteFormats": ["FB2"]}))
        assert not self.FILE.exists()

    def test_failure_leaves_the_file_and_its_path(self, admin_client, no_raise, db_test, monkeypatch):
        _choose_cover(admin_client, 2, make_png())
        before = _state(db_test)
        target, error = FAILURES["commit"]
        with monkeypatch.context() as patched:
            patched.setattr(target, _fail(error))
            assert no_raise.put("/api/books/2", json={"commitCover": True}).status_code == 500
        assert _state(db_test) == before
        assert self._path(db_test) == self.PATH

    @pytest.mark.parametrize("body", [{"commitCover": True}, {"deleteFormats": ["FB2"]}], ids=["cover", "delete"])
    def test_missing_file_does_not_stop_the_change(self, admin_client, db_test, body):
        """Под именем нового файла лежит посторонний: его не трогает ни то, ни другое."""
        self.FILE.unlink()
        stray = LIBRARY / "2" / "book.fb2"
        stray.write_bytes((FIXTURES / "with-cover.fb2").read_bytes())
        before = stray.read_bytes()
        _choose_cover(admin_client, 2, make_png())
        assert_ok(admin_client.put("/api/books/2", json=body))
        assert stray.read_bytes() == before


class TestReplacedFile:
    OLD = b"old " * 100
    NEW = b"new " * 100

    def _book(self) -> Path:
        book = LIBRARY / "1" / "book.fb2"
        book.write_bytes(self.OLD)
        return book

    def _write(self, target: str) -> None:
        with open(target, "wb", buffering=0) as f:
            for start in range(0, len(self.NEW), 100):
                f.write(self.NEW[start:start + 100])

    def test_is_whole_at_every_moment(self, db):
        """Процесс могут убить на любой строке: под именем книги лежит прежний файл или новый целиком."""
        book = self._book()
        seen: list[bytes | None] = []

        def look(_frame, _event, _arg):
            sys.settrace(None)
            seen.append(book.read_bytes() if book.exists() else None)
            sys.settrace(look)
            return look

        sys.settrace(look)
        try:
            with change_folder(db, 1) as folder:
                folder.remove_book("data/library/1/book.fb2")
                folder.put_book("fb2", self._write)
        finally:
            sys.settrace(None)
        assert set(seen) == {self.OLD, self.NEW}
        assert book.read_bytes() == self.NEW
        assert sorted(_files(LIBRARY / "1")) == ["book.fb2"]

    @pytest.mark.parametrize("failed", [False, True])
    def test_copy_left_by_a_killed_process_is_not_used(self, db, failed):
        book = self._book()
        left = {"book.fb2.bak": b"old style", "book.fb2.0123.bak": b"left by the killed one"}
        for name, content in left.items():
            (LIBRARY / "1" / name).write_bytes(content)

        try:
            with change_folder(db, 1) as folder:
                folder.put_book("fb2", self._write)
                if failed:
                    raise RuntimeError("сбой")
        except RuntimeError:
            pass
        assert _files(LIBRARY / "1") == {**left, "book.fb2": self.OLD if failed else self.NEW}
        assert book.exists()

    def test_second_change_of_the_same_file_keeps_the_first_copy(self, db):
        self._book()
        with pytest.raises(RuntimeError), change_folder(db, 1) as folder:
            folder.put_book("fb2", self._write)
            folder.put_book("fb2", self._write)
            raise RuntimeError("сбой")
        assert _files(LIBRARY / "1") == {"book.fb2": self.OLD}

    def test_path_outside_library_is_refused(self, db, monkeypatch):
        book = self._book()
        monkeypatch.setattr(book_folder, "LIBRARY_ROOT_PREFIX", "/nonexistent/library/root/")
        with pytest.raises(BadInputError, match="Path escapes allowed root"), change_folder(db, 1) as folder:
            folder.put_book("fb2", self._write)
        assert book.read_bytes() == self.OLD


class TestCover:
    def test_only_the_new_cover_is_left(self, admin_client):
        (LIBRARY / "2" / "cover.gif").write_bytes(b"left over")
        _choose_cover(admin_client, 2, make_png())
        assert_ok(admin_client.put("/api/books/2", json={"commitCover": True}))
        assert [name for name in _files(LIBRARY / "2") if name.startswith("cover")] == ["cover.png"]

    def test_unsuitable_file_does_not_deprive_the_others(self, admin_client):
        """Повреждённый FB2 остаётся прежним, EPUB, до которого очередь доходит позже, получает новую обложку."""
        assert_ok(admin_client.post("/api/books/2/add-format", json={"tempIds": [_upload(admin_client, "minimal.epub")]}))
        fb2 = LIBRARY / "2" / "book.fb2"
        fb2.write_bytes(b"not a book")
        picture = make_jpeg(color="orange")
        _choose_cover(admin_client, 2, picture)
        assert_ok(admin_client.put("/api/books/2", json={"commitCover": True}))

        assert fb2.read_bytes() == b"not a book"
        cover = parse_book(str(LIBRARY / "2" / "book.epub"), "epub").cover
        assert cover is not None and cover.data == picture

    def test_database_decides_whether_there_is_a_cover(self, admin_client, db_test):
        db_test.execute("UPDATE books SET cover_path = NULL WHERE id = 2")
        db_test.commit()
        assert (LIBRARY / "2" / "cover.jpg").exists()
        assert_not_found(admin_client.get("/api/covers/2"), message_matches="Обложка не найдена")
