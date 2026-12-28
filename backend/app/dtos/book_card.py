"""Unified DTO for book-in-list across all endpoints.

Single Pydantic class returned by catalog, author detail, series detail, tag
detail, shelf detail, and search endpoints. Replaces the previous per-endpoint
DTOs (BookListItem, EntityBookItem, TagDetailBookItem, BookItem) and the
shelf-list builder `row_to_book_item`.

Snake-case Python fields; camelCase wire via RESPONSE_CONFIG alias_generator.
Accepts snake keys from DAL TypedDicts (populate_by_name=True).
"""
from pydantic import BaseModel

from ._aliases import RESPONSE_CONFIG
from ._refs import AuthorRef, SeriesRef, TagRef


class BookCardItem(BaseModel):
    """Минимально достаточный набор полей для рендеринга карточки книги
    в любом списке. Контракт един по форме — все list-эндпоинты возвращают
    одну и ту же структуру.
    """
    model_config = RESPONSE_CONFIG

    id: int
    title: str
    authors: list[AuthorRef]
    series: SeriesRef | None
    series_number: float | None
    cover_path: str | None
    """Адрес обложки; None — у книги её нет."""
    rating: int | None
    is_read: bool
    tags: list[TagRef]


class BookDetailItem(BookCardItem):
    """Полная книжная модель — карточечный контракт плюс детальные поля
    (описание, язык, издательство, временные метки). Используется на
    детальной странице книги. BookCardItem — строгое подмножество.
    Поле `tags` унаследовано от BookCardItem.
    """
    sort_title: str | None
    description: str | None
    language: str | None
    publisher: str | None
    pub_date: str | None
    added_at: str
    updated_at: str
    recap_path: str | None = None
