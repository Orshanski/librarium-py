"""Book request DTOs, write-input TypedDicts, and Response DTOs."""
from typing import Annotated, NotRequired, TypedDict

from pydantic import BaseModel, Field

from ._aliases import BODY_CONFIG, RESPONSE_CONFIG
from ._refs import AuthorRef, TagRef, SeriesRef
from ._types import FormatCode, TempIdStr
from .book_card import BookCardItem, BookDetailItem


class UpdateBookBody(BaseModel):
    model_config = BODY_CONFIG

    title: str | None = None
    description: str | None = None
    language: str | None = None
    publisher: str | None = None
    pub_date: str | None = None
    series_id: int | str | None = None
    series_number: float | str | None = None
    author_ids: list[int | str] | None = None
    tag_ids: list[int | str] | None = None
    isbn: str | None = None
    add_formats: Annotated[list[TempIdStr], Field(max_length=10)] | None = None
    delete_formats: Annotated[list[FormatCode], Field(max_length=10)] | None = None
    cover_temp_id: TempIdStr | None = None
    """Новая обложка, загруженная в этой правке."""


class BookCreateData(TypedDict):
    """Write-data for `dal.books.create_book`. Built in upload_service from
    CreateBookMetadataIn + resolved author/series/tag IDs."""
    title: str
    sort_title: NotRequired[str]
    description: NotRequired[str | None]
    language: NotRequired[str | None]
    publisher: NotRequired[str | None]
    pub_date: NotRequired[str | None]
    series_id: NotRequired[int | None]
    series_number: NotRequired[float | None]
    cover_path: NotRequired[str | None]
    author_ids: list[int]
    tag_ids: list[int]
    isbn: NotRequired[str | None]


class BookUpdateData(TypedDict, total=False):
    """Write-data for `dal.books.update_book`. Partial — only provided keys
    are updated. `total=False` because every field is optional for PATCH
    semantics (matches `UpdateBookBody.model_dump(exclude_unset=True)`)."""
    title: str | None
    description: str | None
    language: str | None
    publisher: str | None
    pub_date: str | None
    series_id: int | str | None
    series_number: float | None
    author_ids: list[int | str]
    tag_ids: list[int | str]
    isbn: str | None
    sort_title: str
    cover_path: str


# ---------------------------------------------------------------------------
# Read-path row TypedDicts (L3a)
# ---------------------------------------------------------------------------

class BookListRow(TypedDict):
    """Single row from `dal.books.get_books` (list) and `get_book_by_id` (single row).

    Authors/tags are returned as list[Ref] after parse_book_row_aggregates;
    series is SeriesRef or None. Columns author_ids/tag_ids/series_id/series_name
    are not in the row (id is already inside the ref objects).
    """
    id: int
    title: str
    sort_title: str | None
    description: str | None
    language: str | None
    publisher: str | None
    pub_date: str | None
    series: SeriesRef | None
    series_number: float | None
    cover_path: str | None
    added_at: str
    updated_at: str
    authors: list[AuthorRef]
    tags: list[TagRef]
    rating: int | None
    is_read: int | None  # SQLite BOOLEAN stored as 0/1; NULL via LEFT JOIN


class BookFileRow(TypedDict):
    id: int
    format: str
    file_path: str
    # file_size: schema allows NULL (INTEGER without NOT NULL); every
    # current insert site provides a value, but the type reflects the
    # column contract, not the insert invariant.
    file_size: int | None


class PublicationAuthor(AuthorRef):
    """Автор книги с именем для сортировки — для записи каталога OPDS."""
    sort_name: str | None


class PublicationFile(BaseModel):
    format: str
    file_size: int | None


class PublicationRow(TypedDict):
    """Строка `dal.books.get_publication_rows` — книга для записи каталога OPDS."""
    id: int
    title: str
    description: str | None
    language: str | None
    publisher: str | None
    pub_date: str | None
    cover_path: str | None
    updated_at: str
    series_number: float | None
    series: SeriesRef | None
    authors: list[PublicationAuthor]
    tags: list[TagRef]
    files: list[PublicationFile]
    isbn: str | None


class BookFileLookup(TypedDict):
    """Narrow lookup shape from `dal.books.get_book_file` — returns only
    `id` and `file_path`, not the full `BookFileRow` (R-A: distinct shape,
    distinct TypedDict)."""
    id: int
    file_path: str


class BookIdentifierRow(TypedDict):
    type: str
    value: str


class DuplicateHit(TypedDict):
    """Строка из `find_duplicates_by_title` — субмножество колонок книги для upload-dedup UI."""
    id: int
    title: str
    cover_path: str | None
    updated_at: str
    authors: list[AuthorRef]


# ---------------------------------------------------------------------------
# Response DTOs (L4) — Pydantic, service→router boundary only. R-B: never
# used as DAL row type; construction happens in service layer only.
# ---------------------------------------------------------------------------


class BookFileItem(BaseModel):
    """Book file (format) item in detail response."""
    model_config = RESPONSE_CONFIG

    id: int
    format: str
    file_size: int | None = None


class BookIdentifierItem(BaseModel):
    """Book identifier (e.g. ISBN) in detail response."""
    model_config = RESPONSE_CONFIG

    type: str
    value: str


class DuplicateHitItem(BaseModel):
    """Duplicate candidate item in upload-dedup response."""
    model_config = RESPONSE_CONFIG

    id: int
    title: str
    authors: list[AuthorRef]
    cover_url: str | None
    """None — у книги нет обложки."""


class BookDetailResponse(BaseModel):
    """Response for GET /api/books/{book_id}.

    Wire format (camelCase): {"book": {...}, "files": [...], "identifiers": [...], "isbn": str | null}
    `book` uses the unified BookDetailItem shape (card-level fields plus
    detail fields). Built in service layer via
    `services.book_item_builder.row_to_book_detail_item` — `cover_path` is
    the API URL `/api/covers/{id}?t=<updated_at>`, not the raw DB column.
    """
    model_config = RESPONSE_CONFIG

    book: BookDetailItem
    files: list[BookFileItem]
    identifiers: list[BookIdentifierItem]
    isbn: str | None


class BookListResponse(BaseModel):
    """Response for GET /api/books (paginated catalog).

    Wire format (camelCase): {"books": [...], "hasMore": bool}
    `books` contains at most `page_size` rows; `hasMore` signals that more
    rows exist beyond the current cursor.

    Items use the unified BookCardItem shape (card-level fields only) —
    the same contract is returned by shelves/authors/series/tags list
    endpoints. Detail-only fields (description, language, publisher,
    pubDate, isbn, tags, formats, sortTitle, addedAt, updatedAt) live in
    BookDetailResponse for GET /api/books/{id}.
    """
    model_config = RESPONSE_CONFIG

    books: list[BookCardItem]
    has_more: bool
