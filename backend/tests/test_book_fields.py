"""Сведения о книге готовятся к записи одинаково при создании и при правке."""
from pathlib import Path

import pytest

from tests._helpers import assert_error, assert_ok, fetch_all

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "books"

OPTIONAL = ("description", "language", "publisher", "pubDate", "isbn")


def _create(client, metadata: dict):
    with open(FIXTURES / "minimal.fb2", "rb") as f:
        temp_id = assert_ok(client.post("/api/upload", files={"file": ("a.fb2", f)}))["tempId"]
    return client.post("/api/books/create", json={"tempIds": [temp_id], "metadata": metadata})


def _update(client, metadata: dict):
    names = {"authors": "authorIds", "tags": "tagIds", "series": "seriesId"}
    body = {names.get(key, key): value for key, value in metadata.items()}
    for key in ("authorIds", "tagIds"):
        if key in body:
            body[key] = body[key].split(",")
    return client.put("/api/books/1", json=body)


SAVE = {"create": _create, "update": _update}


def _stored(db, response) -> tuple[int, dict]:
    book_id = assert_ok(response).get("bookId", 1)
    [row] = fetch_all(db, f"SELECT * FROM books WHERE id = {book_id}")
    return book_id, dict(row)


@pytest.mark.parametrize("save", SAVE.values(), ids=SAVE)
class TestBothWays:
    @pytest.mark.parametrize("title", ["", "   "])
    def test_book_without_title_is_refused(self, admin_client, save, title):
        assert_error(save(admin_client, {"title": title}), 400, message_matches="У книги нет названия")

    def test_title_is_trimmed(self, admin_client, db_test, save):
        _, book = _stored(db_test, save(admin_client, {"title": "  The Книга "}))
        assert (book["title"], book["sort_title"]) == ("The Книга", "Книга")

    def test_empty_field_is_no_value(self, admin_client, db_test, save):
        book_id, book = _stored(db_test, save(admin_client, {"title": "Книга", **dict.fromkeys(OPTIONAL, "")}))
        assert [book[key] for key in ("description", "language", "publisher", "pub_date")] == [None] * 4
        assert fetch_all(db_test, f"SELECT * FROM book_identifiers WHERE book_id = {book_id}") == []

    def test_names_are_trimmed_and_blank_ones_skipped(self, admin_client, db_test, save):
        book_id, _ = _stored(db_test, save(
            admin_client, {"title": "Книга", "authors": " Новый Автор , ", "tags": " новый жанр ,", "series": " Новая "},
        ))
        for query, expected in (
            ("SELECT name FROM authors JOIN book_authors ON author_id = id", "Новый Автор"),
            ("SELECT name FROM tags JOIN book_tags ON tag_id = id", "новый жанр"),
        ):
            [row] = fetch_all(db_test, f"{query} WHERE book_id = {book_id}")
            assert row["name"].lower() == expected.lower()
        [series] = fetch_all(db_test, f"SELECT s.name FROM series s JOIN books b ON b.series_id = s.id WHERE b.id = {book_id}")
        assert series["name"] == "Новая"


def test_title_cannot_be_erased(admin_client):
    assert_error(admin_client.put("/api/books/1", json={"title": None}), 400, message_matches="У книги нет названия")


def test_empty_fields_over_empty_ones_change_nothing(admin_client, captured_domain_events):
    fields = dict.fromkeys(OPTIONAL, "")
    assert_ok(admin_client.put("/api/books/1", json=fields))
    captured_domain_events.clear()
    assert_ok(admin_client.put("/api/books/1", json=fields))
    assert captured_domain_events == []
