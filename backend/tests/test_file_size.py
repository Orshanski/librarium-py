import pytest

from app.file_size import format_size

# Та же таблица — в `frontend/src/utils/format-size.test.tsx`: на странице и в отказе сервера размер один.
SIZES = [
    (0, "0 КБ"),
    (512, "1 КБ"),
    (2560, "3 КБ"),
    (500 * 1024, "500 КБ"),
    (1048576, "1.0 МБ"),
    (1310720, "1.3 МБ"),
    (2_500_000, "2.4 МБ"),
]


@pytest.mark.parametrize("size, text", SIZES)
def test_size_is_written_as_on_the_page(size, text):
    assert format_size(size) == text
