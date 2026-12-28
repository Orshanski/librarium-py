"""Номер книги в серии: из файла, при создании и в правке — один ответ на одну строку, кроме нуля в файле."""
import pytest

from app.parsers import parse_book
from tests._helpers import assert_ok
from tests._helpers.books import make_epub

FB2 = (
    '<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info>'
    "<book-title>Книга</book-title>{sequence}</title-info></description><body><p>Текст</p></body></FictionBook>"
)

# Что написано → номер в базе.
CASES = {
    "0": 0, "00": 0, "1": 1, "10": 10, "100": 100, "1.5": 1.5, "2.50": 2.5, "1,5": 1.5, ".5": 0.5, "-1": -1, " 3 ": 3, "3 том": 3,
    "": None, "том": None, "nan": None, "inf": None, "9" * 400: None,
}


def _fb2(number: str) -> bytes:
    return FB2.format(sequence=f'<sequence name="Цикл" number="{number}"/>').encode()


def _upload(client, number: str) -> dict:
    return assert_ok(client.post("/api/upload", files={"file": ("a.fb2", _fb2(number))}))


def _create(client, uploaded: dict, **changed) -> int:
    body = {"tempIds": [uploaded["tempId"]], "metadata": {**uploaded["metadata"], **changed}}
    return assert_ok(client.post("/api/books/create", json=body))["bookId"]


def _number(client, book_id: int) -> float | None:
    return assert_ok(client.get(f"/api/books/{book_id}"))["book"]["seriesNumber"]


@pytest.mark.parametrize(("written", "number"), CASES.items(), ids=[text[:9] or "пусто" for text in CASES])
class TestSameAnswerEverywhere:
    def test_in_the_file(self, admin_client, tmp_path, written, number):
        """Номер из файла доходит до библиотеки, на странице загрузки он виден строкой.

        Ноль в файле значит, что номера нет: так его пишут программы, собиравшие книги."""
        number = number or None
        uploaded = _upload(admin_client, written)
        assert uploaded["metadata"]["seriesNumber"] == ("" if number is None else f"{number:g}")
        assert _number(admin_client, _create(admin_client, uploaded)) == number

        index = f'<meta name="calibre:series_index" content="{written}"/>'
        epub = make_epub(tmp_path / "b.epub", {}, "", metadata=index)
        assert parse_book(str(epub), "epub").series_number == number

    def test_when_created(self, admin_client, written, number):
        uploaded = _upload(admin_client, "")
        assert _number(admin_client, _create(admin_client, uploaded, series="Цикл", seriesNumber=written)) == number

    def test_when_edited(self, admin_client, written, number):
        assert_ok(admin_client.put("/api/books/2", json={"seriesNumber": 7}))
        assert_ok(admin_client.put("/api/books/2", json={"seriesNumber": written}))
        assert _number(admin_client, 2) == number


def test_number_is_removed_in_edit(admin_client):
    assert_ok(admin_client.put("/api/books/2", json={"seriesNumber": 7}))
    assert_ok(admin_client.put("/api/books/2", json={"seriesNumber": None}))
    assert _number(admin_client, 2) is None
