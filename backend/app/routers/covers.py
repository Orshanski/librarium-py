from typing import Annotated
import sqlite3
from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import FileResponse
import logging

from ..auth import CurrentUser, get_current_user, require_admin
from ..config import MAX_COVER_SIZE
from ..database import db_session
from ..dtos.covers import CoverUploadResponse
from ..file_size import too_large
from ..services import cover_service
from ..services.temp_files import temp_cover
from ._file_responses import cover_response
from ._validators import TempIdStr

log = logging.getLogger("librarium.covers")

router = APIRouter(tags=["covers"])


@router.get("/api/covers/{book_id}")
def get_cover(
    book_id: int,
    user: Annotated[CurrentUser, Depends(get_current_user)],
    db: Annotated[sqlite3.Connection, Depends(db_session)],
    full: int = 0,
):
    return cover_response(db, book_id, full=bool(full))


@router.post("/api/books/{book_id}/cover")
async def upload_cover(
    book_id: int,
    user: Annotated[CurrentUser, Depends(require_admin)],
    db: Annotated[sqlite3.Connection, Depends(db_session)],
    file: Annotated[UploadFile, File()],
) -> CoverUploadResponse:
    file.file.seek(0, 2)
    size = file.file.tell()
    file.file.seek(0)
    if size > MAX_COVER_SIZE:
        raise too_large("Файл обложки", size, MAX_COVER_SIZE)

    content = await file.read()
    temp_id = cover_service.upload_temp(db, book_id, content, file.content_type or "")
    return CoverUploadResponse(coverTempId=temp_id, tempCoverUrl=cover_service.temp_cover_url(temp_id))


@router.get("/api/uploads/cover/{temp_id}")
def get_temp_cover(temp_id: TempIdStr, user: Annotated[CurrentUser, Depends(get_current_user)]):
    return FileResponse(temp_cover(temp_id).path, headers={"Cache-Control": "no-cache"})
