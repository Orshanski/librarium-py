"""Папка книги в библиотеке: как называются её файлы и как они меняются."""
import logging
import os
import shutil
import sqlite3
import uuid
from collections.abc import Callable, Generator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from ..book_formats import BOOK_EXTENSIONS
from ..config import DB_PATH_PREFIX, LIBRARY_DIR, db_path_for
from ..covers.picture import COVER_MEDIA_TYPES
from ..database import add_after_commit_hook, add_after_rollback_hook
from ..exceptions import BadInputError
from ..logging_utils import safe as safe_log

log = logging.getLogger("librarium.services.book_folder")

_LIBRARY_ROOT = os.path.realpath(str(LIBRARY_DIR))
LIBRARY_ROOT_PREFIX = _LIBRARY_ROOT + os.sep

Write = Callable[[str], object]
"""Записывает файл целиком по данному пути."""


def book_dir(book_id: int) -> str:
    return os.path.join(_LIBRARY_ROOT, str(int(book_id)))


@dataclass(frozen=True)
class StoredFile:
    db_path: str
    size: int


class FolderChange:
    """Изменение папки книги до записи в базу; открывает его `change_folder`.

    Под именем файла всегда лежит целый файл, прежний или новый: новый пишется рядом и встаёт на место
    одним действием, а удаления ждут записи в базу.
    """

    def __init__(self, book_id: int) -> None:
        self.book_id = int(book_id)
        self._dir = book_dir(self.book_id)
        self._dir_is_new = not os.path.isdir(self._dir)
        # У каждого изменения имена свои: копию, оставшуюся от прерванного, следующее не тронет.
        self._mark = uuid.uuid4().hex
        self._kept: dict[str, str | None] = {}
        self._removed: set[str] = set()
        self._at_end: list[Callable[[], object]] = []
        self._ended = False

    def put_book(self, ext: str, write: Write) -> StoredFile:
        if ext not in BOOK_EXTENSIONS:
            raise BadInputError(f"Unsupported book extension: {ext!r}")
        return self._put(os.path.join(self._dir, f"book.{ext}"), write)

    def remove_book(self, db_path: str) -> None:
        """Убрать файл `book_files.file_path`; файла может уже не быть."""
        path = stored_path(db_path)
        if path:
            self._removed.add(path)

    def put_cover(self, ext: str, write: Write) -> StoredFile:
        """Поставить обложку вместо всех прежних."""
        covers = {name: os.path.join(self._dir, f"cover.{name}") for name in COVER_MEDIA_TYPES}
        stored = self._put(covers[ext], write)
        self._removed.update(path for name, path in covers.items() if name != ext)
        return stored

    def at_end(self, action: Callable[[], object]) -> None:
        """Выполнить `action`, когда изменение записано или отменено."""
        self._at_end.append(action)

    def finish(self) -> None:
        if self._end():
            for path in [*self._removed, *filter(None, self._kept.values())]:
                _quietly(_remove, path)
            self._run_at_end()

    def undo(self) -> None:
        if self._end():
            for path, copy in self._kept.items():
                if copy:
                    _quietly(_replace, copy, path)
                else:
                    _quietly(_remove, path)
            if self._dir_is_new and os.path.isdir(self._dir):
                _quietly(os.rmdir, self._dir)
            self._run_at_end()

    def _put(self, path: str, write: Write) -> StoredFile:
        os.makedirs(self._dir, exist_ok=True)
        new = f"{path}.{self._mark}.new"
        try:
            write(new)
            if path not in self._kept:
                self._kept[path] = self._keep(path)
            _replace(new, path)
        except BaseException:
            _quietly(_remove, new)
            raise
        self._removed.discard(path)
        return StoredFile(db_path_for(self.book_id, os.path.basename(path)), os.path.getsize(path))

    def _keep(self, path: str) -> str | None:
        """Копия прежнего файла для отката; None — его не было."""
        if not os.path.isfile(path):
            return None
        copy = f"{path}.{self._mark}.bak"
        try:
            _copy(path, copy)
        except BaseException:
            _quietly(_remove, copy)
            raise
        return copy

    def _end(self) -> bool:
        # Хуки отката вызываются и тогда, когда после удачной записи упал чужой хук.
        if self._ended:
            return False
        self._ended = True
        return True

    def _run_at_end(self) -> None:
        for action in self._at_end:
            _quietly(action)


@contextmanager
def change_folder(db: sqlite3.Connection, book_id: int) -> Generator[FolderChange]:
    """Изменить папку книги вместе с базой: не записалась база — папка прежняя."""
    change = FolderChange(book_id)
    try:
        yield change
    except BaseException:
        change.undo()
        raise
    if add_after_commit_hook(db, change.finish):
        add_after_rollback_hook(db, change.undo)
    else:
        change.finish()


def delete_folder(book_id: int) -> None:
    path = os.path.normpath(book_dir(book_id))
    if not path.startswith(LIBRARY_ROOT_PREFIX):
        raise BadInputError(f"Path escapes allowed root: {path}")
    if os.path.isdir(path):
        shutil.rmtree(path)


def stored_path(db_path: str) -> str | None:
    """Файл по пути, записанному в базе; None — его нет или путь ведёт за пределы библиотеки."""
    try:
        candidate = (LIBRARY_DIR / Path(db_path).relative_to(DB_PATH_PREFIX)).resolve()
        candidate.relative_to(LIBRARY_DIR.resolve())
    except (ValueError, OSError):
        return None
    return str(candidate) if candidate.is_file() else None


def _quietly(action: Callable[..., object], *args: str) -> None:
    try:
        action(*args)
    except OSError as e:
        log.error("Failed to clean up book folder: %s", safe_log(e))


# Проверка пути стоит у каждого обращения к диску: через общую функцию CodeQL её не видит (backend/CLAUDE.md).

def _copy(source: str, target: str) -> None:
    source, target = os.path.normpath(source), os.path.normpath(target)
    if not source.startswith(LIBRARY_ROOT_PREFIX) or not target.startswith(LIBRARY_ROOT_PREFIX):
        raise BadInputError(f"Path escapes allowed root: {target}")
    shutil.copy2(source, target)


def _replace(source: str, target: str) -> None:
    source, target = os.path.normpath(source), os.path.normpath(target)
    if not source.startswith(LIBRARY_ROOT_PREFIX) or not target.startswith(LIBRARY_ROOT_PREFIX):
        raise BadInputError(f"Path escapes allowed root: {target}")
    os.replace(source, target)


def _remove(path: str) -> None:
    path = os.path.normpath(path)
    if not path.startswith(LIBRARY_ROOT_PREFIX):
        raise BadInputError(f"Path escapes allowed root: {path}")
    Path(path).unlink(missing_ok=True)
