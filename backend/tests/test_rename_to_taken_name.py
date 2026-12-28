"""Переименование автора, серии или жанра в имя, которое уже занято (q6cu)."""
import pytest

from tests._helpers import assert_error, assert_ok, fetch_all

CASES = {
    "authors": ("Автор с таким именем уже есть", "Занятый автор", " Занятый автор "),
    "series": ("Серия с таким названием уже есть", "Занятая серия", " Занятая серия "),
    # Имя жанра сравнивается в том виде, в каком хранится: с большой буквы.
    "tags": ("Жанр с таким названием уже есть", "Занятый жанр", "занятый жанр"),
}


@pytest.fixture(params=CASES)
def entity(request, db_test):
    table = request.param
    text, stored, typed = CASES[table]
    columns = "name" if table == "tags" else "name, sort_name"
    values = (stored,) if table == "tags" else (stored, stored)
    for row in (values, tuple(f"{value} второй" for value in values)):
        db_test.execute(f"INSERT INTO {table} ({columns}) VALUES ({', '.join('?' * len(row))})", row)
    db_test.commit()
    ids = {row["name"]: row["id"] for row in fetch_all(db_test, f"SELECT id, name FROM {table}")}
    return table, ids[stored], ids[f"{stored} второй"], typed, text


def test_taken_name_is_refused_with_a_reason(admin_client, db_test, captured_domain_events, entity):
    table, _, second, typed, text = entity
    before = [tuple(row) for row in fetch_all(db_test, f"SELECT * FROM {table}")]
    assert_error(admin_client.put(f"/api/{table}/{second}", json={"name": typed}), 409, message_matches=text)
    assert [tuple(row) for row in fetch_all(db_test, f"SELECT * FROM {table}")] == before
    assert captured_domain_events == []


def test_own_name_is_not_taken(admin_client, entity):
    table, first, _, typed, _ = entity
    assert_ok(admin_client.put(f"/api/{table}/{first}", json={"name": typed}))
