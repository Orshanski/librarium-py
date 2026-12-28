"""Upload request DTOs and Response DTOs."""
from typing import Annotated

from pydantic import BaseModel, Field

from ._aliases import BODY_CONFIG, RESPONSE_CONFIG
from ._types import TempIdStr
from .books import DuplicateHitItem


class CreateBookMetadataIn(BaseModel):
    """Input shape for upload create-book body. Strict camel wire, extra=forbid."""
    model_config = BODY_CONFIG

    title: str
    authors: str = ""
    series: str = ""
    series_number: str = ""
    description: str = ""
    language: str = ""
    tags: str = ""
    publisher: str = ""
    pub_date: str = ""
    isbn: str = ""


class CreateBookMetadataOut(BaseModel):
    """Output shape for upload parse response. Snake Python, camel wire."""
    model_config = RESPONSE_CONFIG

    title: str
    authors: str = ""
    series: str = ""
    series_number: str = ""
    description: str = ""
    language: str = ""
    tags: str = ""
    publisher: str = ""
    pub_date: str = ""
    isbn: str = ""


class UploadedFilesBody(BaseModel):
    """Загруженные файлы одной книги и файл, чья обложка показана на карточке.

    Этот файл может не входить в `temp_ids`: из двух файлов одного формата в книгу идёт один, а обложка
    бывает только у другого. После записи удаляются все названные.
    """
    model_config = BODY_CONFIG

    temp_ids: Annotated[list[TempIdStr], Field(min_length=1)]
    cover_temp_id: TempIdStr | None = None


class CreateBookBody(UploadedFilesBody):
    metadata: CreateBookMetadataIn = Field(default_factory=CreateBookMetadataIn)  # pyright: ignore[reportArgumentType]


# ---------------------------------------------------------------------------
# Response DTOs (L4) — Pydantic, service→router boundary only.
# ---------------------------------------------------------------------------


class UploadedFileResponse(BaseModel):
    """Response for POST /api/uploads."""
    model_config = RESPONSE_CONFIG

    temp_id: str
    format: str


class UploadParseResponse(UploadedFileResponse):
    """Response for POST /api/upload.

    Wire: {tempId, format, metadata: {title, authors, series, seriesNumber,
    description, language, tags, publisher, pubDate, isbn},
    coverUrl, duplicate: {id, title, authors, coverUrl} | null}.
    """
    cover_url: str | None
    """None — в файле нет обложки."""
    metadata: CreateBookMetadataOut
    duplicate: DuplicateHitItem | None = None


class CreateBookResponse(BaseModel):
    """Response for POST /api/books/create."""
    model_config = RESPONSE_CONFIG

    book_id: int


class AddFormatResponse(BaseModel):
    """Response for POST /api/books/{book_id}/add-format."""
    model_config = RESPONSE_CONFIG

    ok: bool = True
    added: list[str]
    skipped: list[str]
    """Форматы, которые у книги уже были."""
