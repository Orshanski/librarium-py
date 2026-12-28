import os

from ..config import DATA_DIR

THUMBS_DIR = DATA_DIR / "thumbs"
THUMBS_DIR.mkdir(exist_ok=True)


def path(book_id: int) -> str:
    return str(THUMBS_DIR / f"{book_id}.jpg")


def invalidate(book_id: int) -> None:
    """Delete cached thumbnail for a book."""
    thumb = path(book_id)
    if os.path.exists(thumb):
        os.remove(thumb)
