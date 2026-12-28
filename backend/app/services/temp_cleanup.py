"""Загруженные файлы, ещё не попавшие в книгу: где лежат, как называются, когда удаляются.

Обложка, выбранная в правке, хранится под номером своей книги.
"""
import logging
import os
import time
from contextlib import suppress
from dataclasses import dataclass

from ..book_formats import BOOK_EXTENSIONS
from ..config import UPLOADS_DIR
from ..covers.picture import COVER_MEDIA_TYPES, CoverPicture
from ..exceptions import BadInputError
from ..fs_utils import assert_within

log = logging.getLogger("librarium.services.temp_cleanup")

# Grace period для lazy orphan-GC: файлы старше этого возраста считаются
# осиротевшими и удаляются при следующем upload'е. Час — защита от гонок,
# когда два пользователя грузят параллельно: in-flight сессии первого не
# будут снесены upload'ом второго, если они моложе часа.
_GRACE_SECONDS = 3600


@dataclass(frozen=True)
class TempBook:
    path: str
    ext: str

    @property
    def format(self) -> str:
        return self.ext.upper()


@dataclass(frozen=True)
class TempCover:
    path: str
    ext: str


def _book_path(temp_id: str, ext: str) -> str:
    return assert_within(UPLOADS_DIR, UPLOADS_DIR / f"{temp_id}.{ext}")


def _cover_path(temp_id: str, ext: str) -> str:
    return assert_within(UPLOADS_DIR, UPLOADS_DIR / f"{temp_id}-cover.{ext}")


def save_temp_book(temp_id: str, ext: str, content: bytes) -> str:
    path = _book_path(temp_id, ext)
    with open(path, "wb") as f:
        f.write(content)
    return path


def save_temp_cover(temp_id: str, cover: CoverPicture) -> None:
    """Сохранить обложку вместо прежней с тем же номером."""
    delete_temp_cover(temp_id)
    with open(_cover_path(temp_id, cover.ext), "wb") as f:
        f.write(cover.data)


def temp_book(temp_id: str) -> TempBook:
    for ext in BOOK_EXTENSIONS:
        path = _book_path(temp_id, ext)
        if os.path.isfile(path):
            return TempBook(path, ext)
    raise BadInputError("Файл больше не хранится на сервере, загрузите его заново")


def find_temp_cover(temp_id: str) -> TempCover | None:
    for ext in COVER_MEDIA_TYPES:
        path = _cover_path(temp_id, ext)
        if os.path.isfile(path):
            return TempCover(path, ext)
    return None


def temp_cover(temp_id: str) -> TempCover:
    cover = find_temp_cover(temp_id)
    if cover is None:
        raise BadInputError("Новая обложка больше не хранится на сервере, выберите её заново")
    return cover


def delete_temp_files(temp_id: str) -> None:
    """Удалить книгу и обложку с этим номером; уже удалённое — не ошибка."""
    for ext in BOOK_EXTENSIONS:
        with suppress(FileNotFoundError):
            os.remove(_book_path(temp_id, ext))
    delete_temp_cover(temp_id)


def delete_temp_cover(temp_id: str) -> None:
    for ext in COVER_MEDIA_TYPES:
        with suppress(FileNotFoundError):
            os.remove(_cover_path(temp_id, ext))


def cleanup_old_uploads() -> int:
    """Удалить все файлы в UPLOADS_DIR старше _GRACE_SECONDS.

    Вызывается в начале каждого upload-пути (cover_service.upload_temp,
    upload_service.upload_and_parse) — self-healing GC, без scheduler/cron.
    Возвращает количество удалённых файлов; логирует только при >0.

    Идемпотентна и безопасна при параллельных вызовах: race между scandir и
    remove гасится `suppress(FileNotFoundError)`. Directories не трогаем —
    UPLOADS_DIR плоский, только файлы.
    """
    cutoff = time.time() - _GRACE_SECONDS
    removed = 0
    with suppress(FileNotFoundError):
        with os.scandir(str(UPLOADS_DIR)) as entries:
            for entry in entries:
                if not entry.is_file():
                    continue
                try:
                    if entry.stat().st_mtime < cutoff:
                        with suppress(FileNotFoundError):
                            os.remove(entry.path)
                            removed += 1
                except OSError:
                    # stat мог упасть если файл снесли параллельно — нестрашно.
                    continue
    if removed > 0:
        log.info("Cleaned %d orphan upload(s) older than %ds", removed, _GRACE_SECONDS)
    return removed
