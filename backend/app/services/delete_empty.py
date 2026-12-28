"""Удаление пачки записей без книг: можно ли удалить запись, решает её обычное удаление."""
import logging
import sqlite3
from collections.abc import Callable

from ..exceptions import BadInputError, NotFoundError

log = logging.getLogger("librarium.delete_empty")


def delete_empty(
    db: sqlite3.Connection,
    ids: list[int],
    delete_one: Callable[[sqlite3.Connection, int], None],
) -> list[int]:
    """Возвращает id удалённых; запись с книгами или уже удалённая пропускается."""
    deleted = []
    for entity_id in ids:
        try:
            delete_one(db, entity_id)
        except (NotFoundError, BadInputError) as exc:
            log.info("Kept id=%d: %s", int(entity_id), exc)
            continue
        deleted.append(entity_id)
    return deleted
