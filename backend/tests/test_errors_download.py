"""Скачивание: чего именно нет — по-русски, читалка показывает этот текст как есть."""
from app.config import LIBRARY_DIR
from tests._helpers import assert_error


def test_book_has_no_such_format(reader_client):
    resp = reader_client.get("/api/books/1/download?format=pdf")
    assert_error(resp, 404, message_matches="У книги нет файла этого формата")


def test_file_is_missing_on_disk(reader_client):
    (LIBRARY_DIR / "1" / "book.fb2").unlink()
    assert_error(reader_client.get("/api/books/1/download?format=fb2"), 404, message_matches="Файл книги не найден")
