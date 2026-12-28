from typing import Annotated
import logging
import os
import sqlite3

from fastapi import APIRouter, Request, Response, Depends

from ..auth import CurrentUser, get_current_user, get_client_ip, decode_token, COOKIE_NAME
from .. import config
from ..book_formats import UPLOAD_EXTENSIONS
from ..config import JWT_EXPIRE_HOURS
from ..database import db_session
from ..dtos.auth import AuthLoginResponse, AuthLogoutResponse, AuthMeResponse, LoginRequest, UploadLimits
from ..logging_utils import safe as safe_log
from ..services import auth_service

log = logging.getLogger("librarium.auth")

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login")
def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: Annotated[sqlite3.Connection, Depends(db_session)],
) -> AuthLoginResponse:
    ip = get_client_ip(request)
    token, user = auth_service.login(db, body.username, body.password, ip)
    response.set_cookie(
        COOKIE_NAME,
        token,
        httponly=True,
        samesite="lax",
        secure=os.environ.get("SECURE_COOKIE", "").lower() in ("1", "true"),
        max_age=JWT_EXPIRE_HOURS * 3600,
        path="/",
    )
    return AuthLoginResponse(user=user, **_upload_limits().model_dump())


@router.get("/me")
def me(
    user: Annotated[CurrentUser, Depends(get_current_user)], db: Annotated[sqlite3.Connection, Depends(db_session)],
) -> AuthMeResponse:
    account = auth_service.get_me(db, user.user_id)
    return AuthMeResponse(**account.model_dump(), **_upload_limits().model_dump())


def _upload_limits() -> UploadLimits:
    return UploadLimits(maxUploadSize=config.MAX_BOOK_SIZE, uploadExtensions=list(UPLOAD_EXTENSIONS))


@router.post("/logout")
def logout(request: Request, response: Response) -> AuthLogoutResponse:
    token = request.cookies.get(COOKIE_NAME)
    if token:
        try:
            payload = decode_token(token)
            user_id = payload.get("userId")
            log.info("Logout user_id=%s", safe_log(str(user_id)))
        except Exception:
            pass
    response.delete_cookie(COOKIE_NAME, path="/")
    return AuthLogoutResponse()
