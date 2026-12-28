"""Обложка, выбранная в правке книги."""
from tests._helpers import assert_ok


def choose_cover(client, book_id: int, picture: bytes, media_type: str = "image/jpeg") -> str:
    """Загрузить картинку, как это делает форма правки; отдаёт номер, с которым она сохраняется."""
    chosen = {"file": ("cover", picture, media_type)}
    return assert_ok(client.post(f"/api/books/{book_id}/cover", files=chosen))["coverTempId"]
