"""Authentication service — login, current-user, logout.

Rate-limit state is module-level and process-local (same scope as before
the extraction from the router).
"""
import logging
import sqlite3
import threading
import time
from collections import defaultdict

from ..auth import create_token, verify_password
from ..dal import users as dal
from ..dtos.auth import AuthUserResponse, UserInternalRow, UserRow
from ..exceptions import AuthError, RateLimitError
from ..logging_utils import safe as safe_log

log = logging.getLogger("librarium.services.auth")

_MAX_ATTEMPTS = 5
_WINDOW_SEC = 300
_MAX_TRACKED_IPS = 10_000
_login_attempts_lock = threading.Lock()
_login_attempts: dict[str, list[float]] = defaultdict(list)


def _purge_expired_locked(now: float) -> None:
    """Caller must hold _login_attempts_lock."""
    expired = [ip for ip, ts in _login_attempts.items()
               if all(now - t >= _WINDOW_SEC for t in ts)]
    for ip in expired:
        del _login_attempts[ip]


def _check_rate_limit(ip: str) -> bool:
    with _login_attempts_lock:
        now = time.monotonic()
        if len(_login_attempts) > _MAX_TRACKED_IPS:
            _purge_expired_locked(now)
        attempts = _login_attempts[ip]
        _login_attempts[ip] = [t for t in attempts if now - t < _WINDOW_SEC]
        if not _login_attempts[ip]:
            del _login_attempts[ip]
            return True
        return len(_login_attempts[ip]) < _MAX_ATTEMPTS


def _record_attempt(ip: str) -> None:
    with _login_attempts_lock:
        _login_attempts[ip].append(time.monotonic())


def _clear_attempts(ip: str) -> None:
    with _login_attempts_lock:
        _login_attempts.pop(ip, None)


def login(db: sqlite3.Connection, username: str, password: str, ip: str) -> tuple[str, AuthUserResponse]:
    """Authenticate user. Returns (token, user_response).

    Raises:
      RateLimitError: if too many attempts from ip
      AuthError: on invalid credentials
    """
    if not _check_rate_limit(ip):
        log.warning("Login RATE LIMITED ip=%s", safe_log(str(ip)))
        raise RateLimitError("Слишком много попыток входа, попробуйте через несколько минут")

    user = dal.get_user_by_username(db, username)
    if not user or not verify_password(password, user["password_hash"]):
        _record_attempt(ip)
        log.warning(
            "Login FAILED user=%s ip=%s",
            safe_log(str(username)), safe_log(str(ip)),
        )
        raise AuthError("Invalid credentials")

    _clear_attempts(ip)
    log.info(
        "Login OK user=%s ip=%s",
        safe_log(str(user["username"])), safe_log(str(ip)),
    )
    # user.get to stay backward-compatible if users.token_epoch column is absent
    # (pre-migration DB). create_token tolerates 0; revocation check stays inert
    # via _TOKEN_EPOCH_LEGACY_MODE on the request side.
    token = create_token(user["id"], user["role"], user.get("token_epoch", 0))
    return token, _user_response(user)


def get_me(db: sqlite3.Connection, user_id: int) -> AuthUserResponse:
    db_user = dal.get_user_by_id(db, user_id)
    if not db_user:
        raise AuthError("User not found")
    return _user_response(db_user)


def _user_response(row: UserRow | UserInternalRow) -> AuthUserResponse:
    return AuthUserResponse(
        id=row["id"],
        username=row["username"],
        displayName=row["display_name"],
        email=row["email"],
        role=row["role"],
    )
