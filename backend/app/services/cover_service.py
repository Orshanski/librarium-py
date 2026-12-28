import logging
import os
import shutil
import sqlite3
from functools import partial
from pathlib import Path

from PIL import Image

from ..cover_embedder import EMBEDDERS
from ..covers.picture import on_white, read_cover, to_jpeg
from ..dal.books import (
    get_book_files, get_cover_path as dal_cover_path, require_book, update_book_file, update_cover_path,
)
from ..exceptions import BadInputError, NotFoundError
from ..logging_utils import safe as safe_log
from . import thumb
from .book_folder import FolderChange, stored_path
from .temp_cleanup import TempCover, cleanup_old_uploads, delete_temp_cover, find_temp_cover, save_temp_cover

log = logging.getLogger("librarium.services.covers")

_THUMB_HEIGHT = 300


def upload_temp(db: sqlite3.Connection, book_id: int, content: bytes, media_type: str) -> str:
    """Validate image and save as temp cover; `media_type` — вид, объявленный браузером.

    Returns temp cover URL path.

    Raises:
      NotFoundError: if book doesn't exist
      BadInputError: if image is unsupported format or corrupted
    """
    require_book(db, book_id)

    # Self-healing orphan GC: снести brew-старые temp'ы до того как положим
    # свой. Без scheduler/cron — пользовательский upload-поток сам себя
    # обслуживает.
    cleanup_old_uploads()

    cover = read_cover(content, media_type)
    if cover is None or cover.damaged:
        raise BadInputError("Файл не является изображением или повреждён")
    save_temp_cover(str(book_id), cover)
    return temp_cover_url(str(book_id))


def temp_cover_url(temp_id: str) -> str:
    return f"/api/uploads/cover/{temp_id}"


def put_cover(db: sqlite3.Connection, folder: FolderChange, cover: TempCover) -> None:
    """Сделать `cover` обложкой книги в библиотеке; файлы книги остаются прежними."""
    stored = folder.put_cover(cover.ext, lambda target: shutil.copyfile(cover.path, target))
    update_cover_path(db, folder.book_id, stored.db_path)
    folder.at_end(lambda: thumb.invalidate(folder.book_id))


def replace_cover(db: sqlite3.Connection, folder: FolderChange, cover: TempCover) -> None:
    """Заменить обложку книги, в том числе внутри её файлов; негодный файл остаётся прежним."""
    put_cover(db, folder, cover)
    jpeg = to_jpeg(Path(cover.path).read_bytes())
    for file in get_book_files(db, folder.book_id):
        ext = file["format"].lower()
        embed = EMBEDDERS.get(ext)
        if embed is None:
            continue
        source = stored_path(file["file_path"])
        if source is None:
            log.warning("No %s file of book=%d to embed cover into", str(ext), int(folder.book_id))
            continue
        try:
            stored = folder.put_book(ext, partial(embed, source, jpeg))
        except (OSError, BadInputError) as e:
            log.warning("Failed to embed cover into %s of book=%d: %s", str(ext), int(folder.book_id), safe_log(e))
            continue
        update_book_file(db, file["id"], stored.db_path, stored.size)
        if stored.db_path != file["file_path"]:
            folder.remove_book(file["file_path"])


def get_cover_path(db: sqlite3.Connection, book_id: int) -> str:
    """Resolve full cover path for a book. Raises NotFoundError if no cover exists."""
    db_path = dal_cover_path(db, book_id)
    path = stored_path(db_path) if db_path else None
    if path is None:
        raise NotFoundError("Cover not found")
    return path


def thumb_size(width: int, height: int) -> tuple[int, int]:
    """Размер миниатюры для обложки данного размера."""
    ratio = _THUMB_HEIGHT / height
    return int(width * ratio), _THUMB_HEIGHT


def cover_size(db_path: str) -> tuple[int, int] | None:
    """Размер обложки `books.cover_path` по заголовку файла; None, если файла нет или он не читается."""
    path = stored_path(db_path)
    if path is None:
        log.warning("Cover file is missing: %s", safe_log(db_path))
        return None
    try:
        with Image.open(path) as img:
            return img.size
    except (OSError, Image.DecompressionBombError) as e:
        log.warning("Failed to read cover size of %s: %s", safe_log(db_path), safe_log(e))
        return None


def get_thumb(book_id: int, cover_path: str) -> str | None:
    """Generate (or return cached) thumbnail for a cover.

    Returns thumb path on success, or None on any failure. Caller (router)
    decides fallback (e.g. serve full cover when thumb generation failed).
    """
    thumb_path = str(thumb.THUMBS_DIR / f"{book_id}.jpg")
    try:
        if os.path.exists(thumb_path) and os.path.getmtime(thumb_path) >= os.path.getmtime(cover_path):
            return thumb_path
        original = Image.open(cover_path)
        try:
            new_size = thumb_size(original.width, original.height)
            resized = on_white(original).resize(new_size, Image.Resampling.LANCZOS)
        finally:
            original.close()
        try:
            resized.save(thumb_path, "JPEG", quality=80)
        finally:
            resized.close()
        return thumb_path
    except Exception as e:
        log.warning(
            "Failed to generate thumbnail for book=%d: %s",
            int(book_id), safe_log(e),
        )
        return None


def get_temp_cover_path(temp_id: str) -> str:
    """Resolve temp cover path by temp_id. Raises NotFoundError if absent."""
    cover = find_temp_cover(temp_id)
    if cover is None:
        raise NotFoundError("Temp cover not found")
    return cover.path


def discard_temp(db: sqlite3.Connection, book_id: int) -> None:
    """Remove any temp cover files for a book. Raises NotFoundError if book doesn't exist."""
    require_book(db, book_id)
    delete_temp_cover(str(book_id))
