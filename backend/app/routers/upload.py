from typing import Annotated
import logging
import sqlite3

from fastapi import APIRouter, Depends, File, UploadFile

from .. import config
from ..auth import CurrentUser, require_admin
from ..book_formats import UPLOAD_EXTENSIONS, file_extension, format_names
from ..database import db_session
from ..dtos import OkResponse
from ..dtos.upload import (
    AddFormatResponse, CreateBookBody, CreateBookResponse, UploadedFilesBody, UploadParseResponse,
)
from ..events import EventScope, publish_domain_event_after_commit
from ..exceptions import BadInputError
from ..file_size import too_large
from ..logging_utils import safe as safe_log
from ..services import book_service
from ..services.temp_cleanup import delete_temp_files
from ..services.upload_service import upload_and_parse, create_book, add_formats
from ._validators import TempIdStr

log = logging.getLogger("librarium.upload")

router = APIRouter(tags=["upload"])


@router.post("/api/upload", response_model=UploadParseResponse)
async def upload_file(
    user: Annotated[CurrentUser, Depends(require_admin)],
    db: Annotated[sqlite3.Connection, Depends(db_session)],
    file: Annotated[UploadFile, File()],
):
    filename = file.filename or "unknown"
    if file_extension(filename) not in UPLOAD_EXTENSIONS:
        # Тот же текст до отправки файла показывает `hooks/useTempUpload.ts`.
        raise BadInputError(f"Формат файла не поддерживается, нужен {format_names(UPLOAD_EXTENSIONS)}")

    # Check size before reading into memory
    file.file.seek(0, 2)
    size = file.file.tell()
    file.file.seek(0)
    if size > config.MAX_BOOK_SIZE:
        raise too_large("Файл", size, config.MAX_BOOK_SIZE)

    content = await file.read()
    result = await upload_and_parse(db, content, filename)

    log.info(
        "Uploaded temp_id=%s file=%s by user_id=%s",
        str(result.temp_id), safe_log(str(filename)), str(user.user_id),
    )
    return result


@router.delete("/api/uploads/{temp_id}", response_model=OkResponse)
def cleanup_temp(
    temp_id: TempIdStr,
    user: Annotated[CurrentUser, Depends(require_admin)],
):
    delete_temp_files(temp_id)
    return OkResponse()


@router.post("/api/books/create", response_model=CreateBookResponse)
def create_book_from_upload(
    body: CreateBookBody,
    user: Annotated[CurrentUser, Depends(require_admin)],
    # scope="function": запись в базу — до ответа, иначе об отказе записи человек не узнает.
    db: Annotated[sqlite3.Connection, Depends(db_session, scope="function")],
):
    book_id = create_book(db, body.temp_ids, body.cover_temp_id, body.metadata)
    publish_domain_event_after_commit(
        db,
        scope=EventScope(kind="library"),
        event_type="bookCreated",
        payload={"bookId": book_id},
    )
    log.info("Created book=%d by user_id=%s", int(book_id), str(user.user_id))
    return CreateBookResponse(book_id=book_id)


@router.post("/api/books/{book_id}/add-format", response_model=AddFormatResponse)
def add_format_endpoint(
    book_id: int,
    body: UploadedFilesBody,
    user: Annotated[CurrentUser, Depends(require_admin)],
    db: Annotated[sqlite3.Connection, Depends(db_session, scope="function")],
):
    result = add_formats(db, book_id, body.temp_ids, body.cover_temp_id)
    publish_domain_event_after_commit(
        db,
        scope=EventScope(kind="library"),
        event_type="bookUpdated",
        payload=book_service.added_files_payload(
            db, book_id, user.user_id, cover_changed=result.cover_added,
        ),
    )
    log.info(
        "Added formats=%s book=%d by user_id=%s",
        safe_log(",".join(result.added)), int(book_id), str(user.user_id),
    )
    return AddFormatResponse(added=result.added, skipped=result.skipped)
