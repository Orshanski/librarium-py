"""Удаление записей без книг пачкой: /api/authors/delete-empty и /api/series/delete-empty."""
import sqlite3

import pytest
from fastapi.testclient import TestClient

from tests._helpers import assert_error, assert_ok

KINDS = ["authors", "series"]
DELETED_EVENT = {"authors": ("authorDeleted", "authorId"), "series": ("seriesDeleted", "seriesId")}
# id записи с книгами из baseline
WITH_BOOKS = 1


def _add_empty(db, kind: str, name: str) -> int:
    cursor = db.execute(f"INSERT INTO {kind} (name, sort_name) VALUES (?, ?)", (name, name))
    db.commit()
    return cursor.lastrowid


def _ids(db, kind: str) -> set[int]:
    return {row["id"] for row in db.execute(f"SELECT id FROM {kind}")}


def _delete_empty(client, kind: str, ids: list[int]):
    return client.post(f"/api/{kind}/delete-empty", json={"ids": ids})


@pytest.mark.parametrize("kind", KINDS)
def test_deletes_only_listed(admin_client, db, kind):
    first = _add_empty(db, kind, "Empty one")
    second = _add_empty(db, kind, "Empty two")
    unlisted = _add_empty(db, kind, "Empty unlisted")

    assert_ok(_delete_empty(admin_client, kind, [first, second]))

    left = _ids(db, kind)
    assert not {first, second} & left
    assert unlisted in left


@pytest.mark.parametrize("kind", KINDS)
def test_skips_record_with_books_and_missing_one(admin_client, db, captured_domain_events, kind):
    first = _add_empty(db, kind, "Empty one")
    last = _add_empty(db, kind, "Empty two")

    assert_ok(_delete_empty(admin_client, kind, [first, WITH_BOOKS, 999, last]))

    left = _ids(db, kind)
    assert WITH_BOOKS in left
    assert not {first, last} & left

    event_type, id_key = DELETED_EVENT[kind]
    assert [call["event"] for call in captured_domain_events] == [
        {"type": event_type, "payload": {id_key: first}},
        {"type": event_type, "payload": {id_key: last}},
    ]


@pytest.mark.parametrize("kind", KINDS)
def test_reader_is_refused(reader_client, db, kind):
    empty = _add_empty(db, kind, "Empty one")

    assert_error(_delete_empty(reader_client, kind, [empty]), 403)

    assert empty in _ids(db, kind)


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("body", [{"ids": []}, {"ids": [0]}, {}, {"ids": [1], "all": True}])
def test_bad_body_is_rejected(admin_client, kind, body):
    assert admin_client.post(f"/api/{kind}/delete-empty", json=body).status_code == 422


# Ловит: адрес пачки включён и у жанров.
def test_tags_have_no_such_address(admin_client, db):
    tag_id = db.execute("INSERT INTO tags (name) VALUES ('Empty tag')").lastrowid
    db.commit()

    resp = admin_client.post("/api/tags/delete-empty", json={"ids": [tag_id]})

    assert resp.status_code in (404, 405)


@pytest.mark.parametrize("kind", KINDS)
def test_failed_commit_is_reported_and_nothing_is_announced(
    admin_client, db, captured_domain_events, monkeypatch, kind,
):
    from app.main import app

    empty = _add_empty(db, kind, "Empty one")
    client = TestClient(app, raise_server_exceptions=False, cookies=admin_client.cookies)
    client.headers.update({"X-Requested-With": "XMLHttpRequest"})

    def locked(self):
        raise sqlite3.OperationalError("database is locked")

    with monkeypatch.context() as patch:
        patch.setattr("app.database._Connection.commit", locked)
        resp = _delete_empty(client, kind, [empty])

    assert resp.status_code == 500
    assert empty in _ids(db, kind)
    assert captured_domain_events == []


def _filter_cases(db) -> list[tuple[str, dict]]:
    tag_id = db.execute("SELECT tag_id FROM book_tags LIMIT 1").fetchone()["tag_id"]
    author_id = db.execute(
        "SELECT ba.author_id FROM book_authors ba JOIN books b ON b.id = ba.book_id "
        "WHERE b.series_id IS NOT NULL LIMIT 1"
    ).fetchone()["author_id"]
    language = db.execute("SELECT language FROM books WHERE language IS NOT NULL LIMIT 1").fetchone()["language"]
    return [
        ("authors", {"tagIds": tag_id}),
        ("authors", {"language": language}),
        ("series", {"authorIds": author_id}),
        ("series", {"tagIds": tag_id}),
        ("series", {"language": language}),
    ]


# На этом держится «кнопки нет при включённом фильтре»: сайт считает пустые по ответу списка.
# Ловит: условие фильтра по жанру, языку или автору пропускает записи без книг.
def test_filtered_lists_have_no_empty_records(admin_client, db):
    empty = {kind: _add_empty(db, kind, "Empty one") for kind in KINDS}
    # series.tagIds требует серию, у книги которой есть жанр.
    db.execute(
        "INSERT OR IGNORE INTO book_tags (book_id, tag_id) "
        "SELECT (SELECT id FROM books WHERE series_id IS NOT NULL LIMIT 1), tag_id FROM book_tags LIMIT 1"
    )
    db.commit()

    for kind, params in _filter_cases(db):
        rows = admin_client.get(f"/api/{kind}", params=params).json()[kind]
        assert rows, (kind, params)
        assert empty[kind] not in {row["id"] for row in rows}, (kind, params)
        assert all(row["bookCount"] > 0 for row in rows), (kind, params)

    for kind in KINDS:
        rows = admin_client.get(f"/api/{kind}").json()[kind]
        assert empty[kind] in {row["id"] for row in rows}
