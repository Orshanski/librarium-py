from typing import Annotated
import logging
import sqlite3

from fastapi import APIRouter, Depends, Query

from ..auth import CurrentUser, get_current_user, require_admin
from ..database import db_session
from ..dtos import OkResponse
from ..dtos.books import BookDetailResponse, BookListResponse, UpdateBookBody
from ..dtos.catalog import UserSort
from ..events import EventScope, publish_domain_event_after_commit
from ..services import book_service

log = logging.getLogger("librarium.books")

router = APIRouter(prefix="/api/books", tags=["books"])


@router.get("", response_model=BookListResponse)  # no exclude_none: optional fields are nullable DB columns always present in rows
def list_books(
    user: Annotated[CurrentUser, Depends(get_current_user)],
    db: Annotated[sqlite3.Connection, Depends(db_session)],
    sort: UserSort = "addedDesc",
    cursor: int = 0,
    page_size: Annotated[int, Query(alias="pageSize")] = 50,
    author_ids: Annotated[list[int] | None, Query(alias="authorIds")] = None,
    tag_ids: Annotated[list[int] | None, Query(alias="tagIds")] = None,
    series_ids: Annotated[list[int] | None, Query(alias="seriesIds")] = None,
    language: Annotated[list[str] | None, Query()] = None,
):
    return book_service.list_books(
        db,
        user.user_id,
        sort=sort,
        cursor=cursor,
        page_size=min(page_size, 100),
        author_ids=author_ids,
        tag_ids=tag_ids,
        series_ids=series_ids,
        language=language,
    )


@router.get("/{book_id}", response_model=BookDetailResponse)  # no exclude_none: optional fields are nullable DB columns always present in rows
def get_book(book_id: int, user: Annotated[CurrentUser, Depends(get_current_user)], db: Annotated[sqlite3.Connection, Depends(db_session)]):
    return book_service.get_book(db, book_id, user.user_id)


@router.put("/{book_id}", response_model=OkResponse)
def update_book(
    book_id: int,
    body: UpdateBookBody,
    user: Annotated[CurrentUser, Depends(require_admin)],
    # scope="function": запись в базу — до ответа, иначе об отказе записи человек не узнает.
    db: Annotated[sqlite3.Connection, Depends(db_session, scope="function")],
):
    # Снимок детали строится в сервисе для события; клиенту тело не нужно —
    # применение приходит серверным SSE-событием.
    book_service.update_book(db, book_id, body, user.user_id)
    log.info("Updated book=%d by user_id=%s", int(book_id), str(user.user_id))
    return OkResponse()


@router.delete("/{book_id}", response_model=OkResponse)
def delete_book(book_id: int, user: Annotated[CurrentUser, Depends(require_admin)], db: Annotated[sqlite3.Connection, Depends(db_session)]):
    book_service.delete_book(db, book_id)
    publish_domain_event_after_commit(
        db,
        scope=EventScope(kind="library"),
        event_type="bookDeleted",
        payload={"bookId": book_id},
    )
    log.info("Deleted book=%d by user_id=%s", int(book_id), str(user.user_id))
    return OkResponse()
