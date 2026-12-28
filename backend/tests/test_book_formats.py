import pytest

from app.book_formats import file_extension


# Та же таблица — в frontend/src/utils/upload-formats.test.ts.
@pytest.mark.parametrize("name, extension", [
    ("a.fb2", "fb2"),
    ("Том 1. Начало.EPUB", "epub"),
    (".a.fb2", "fb2"),
    ("README", ""),
    ("a.", ""),
    (".fb2", ""),
    ("..fb2", ""),
])
def test_file_extension(name, extension):
    assert file_extension(name) == extension
