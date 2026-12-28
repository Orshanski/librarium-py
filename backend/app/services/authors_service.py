"""Service-layer для authors: raise'ы для not-found и self-merge; делегация в DAL."""
import sqlite3

from ..dal import authors as dal
from ..dtos.entities import AuthorDetailResponse, AuthorsListResponse
from ..exceptions import BadInputError, ConflictError, NotFoundError
from .book_item_builder import row_to_book_card_item


def list_authors(
    db: sqlite3.Connection,
    user_id: int,
    tag_ids: list[int] | None,
    language: list[str] | None,
) -> AuthorsListResponse:
    result = dal.get_authors(db, user_id=user_id, tag_ids=tag_ids, language=language)
    return AuthorsListResponse(authors=result["authors"])


def get_author(db: sqlite3.Connection, author_id: int, user_id: int) -> AuthorDetailResponse:
    """Read author detail. user_id is required: books[] now carries per-user
    rating/is_read via the user_books LEFT JOIN in get_author_books.sql.

    books[] is mapped through row_to_book_card_item — the unified card-level
    contract (BookCardItem); detail-only fields stay in BookDetailResponse.
    """
    result = dal.get_author_by_id(db, author_id, user_id)
    if not result:
        raise NotFoundError("Not found")
    books = [row_to_book_card_item(r) for r in result["books"]]
    return AuthorDetailResponse(author=result["author"], books=books)


def rename_author(db: sqlite3.Connection, author_id: int, name: str) -> bool:
    """Переименовать автора. Raises NotFoundError если автор не существует.

    Existence check уходит на thin queries.author_exists (как в delete_author).
    После этого вызываем queries.get_author_by_id ради row["name"]; book_count
    в строке игнорируется. Запрос содержит LEFT JOIN через book_authors/books
    для агрегата book_count, но это та же стоимость что у author detail endpoint."""
    if not dal.queries.author_exists(db, id=author_id):
        raise NotFoundError("Автор не найден")
    # Сырой запрос, а не dal.get_author_by_id: нужно только имя. Агрегат tags в строке
    # придёт неразобранной JSON-строкой — через parse_book_row_aggregates этот путь не идёт.
    row = dal.queries.get_author_by_id(db, id=author_id)
    if row["name"] == name:
        return False
    if dal.queries.get_author_id_by_name(db, name=name):
        raise ConflictError("Автор с таким именем уже есть")
    dal.rename_author(db, author_id, name)
    return True


def merge_authors(db: sqlite3.Connection, target_id: int, source_id: int) -> bool:
    if target_id == source_id:
        raise BadInputError("Нельзя объединить с самим собой")
    if not dal.queries.author_exists(db, id=source_id):
        return False
    dal.merge_authors(db, target_id, source_id)
    return True


def delete_author(db: sqlite3.Connection, author_id: int) -> None:
    """Делегация. DAL raise'ит NotFoundError/BadInputError (T5) — пропагируем."""
    dal.delete_author(db, author_id)


def get_author_name(db: sqlite3.Connection, author_id: int) -> str:
    """Return author name by id. Raises NotFoundError if author does not exist.

    Используется register_entity_crud для re-read имени после успешного
    rename (payload события *Renamed). Симметрично get_tag_name/get_series_name.
    Вызываем get_author_by_id ради row["name"]; book_count игнорируется."""
    # Сырой запрос, а не dal.get_author_by_id: нужно только имя. Агрегат tags в строке
    # придёт неразобранной JSON-строкой — через parse_book_row_aggregates этот путь не идёт.
    row = dal.queries.get_author_by_id(db, id=author_id)
    if row is None:
        raise NotFoundError("Автор не найден")
    return row["name"]
