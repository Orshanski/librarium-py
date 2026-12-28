"""Обложка по адресу из сети."""
import logging
from collections.abc import Collection
from urllib.parse import urlparse

import httpx

from ..config import MAX_COVER_SIZE
from ..exceptions import BadInputError, ForbiddenError, UpstreamError
from ..file_size import too_large
from ..logging_utils import safe as safe_log
from ..ssrf import is_safe_url
from .picture import NOT_A_PICTURE, picture_type

log = logging.getLogger("librarium.covers.download")

_MAX_REDIRECTS = 5
_TIMEOUT_SEC = 15.0
_HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; Librarium/1.0)"}
_REFUSED = "Обложку с этого адреса скачать нельзя"
_NOT_GIVEN = "Сайт с обложкой её не отдаёт"


class UpstreamStatusError(Exception):
    """Чужой сервер ответил не 200."""

    def __init__(self, status_code: int) -> None:
        super().__init__(_NOT_GIVEN)
        self.status_code = status_code


def download_cover(url: str, allowed_hosts: Collection[str] | None = None) -> tuple[bytes, str]:
    """Содержимое картинки и её вид из Content-Type; `allowed_hosts` — None, если годится любой внешний адрес.

    Перенаправления проходятся вручную: каждый следующий адрес проверяется как первый, а внутренний
    отклоняется всегда.

    Raises: BadInputError — не http, не картинка или больше предела; ForbiddenError — адрес не разрешён;
    UpstreamStatusError — ответ не 200; UpstreamError — чужой сервер недоступен или перенаправляет без конца.
    """
    if urlparse(url).scheme not in ("http", "https"):
        raise BadInputError(_REFUSED)
    for _ in range(_MAX_REDIRECTS + 1):
        if allowed_hosts is not None and urlparse(url).hostname not in allowed_hosts:
            raise ForbiddenError(_REFUSED)
        if not is_safe_url(url):
            raise ForbiddenError(_REFUSED)
        try:
            with httpx.stream(
                "GET", url, timeout=_TIMEOUT_SEC, headers=_HEADERS, follow_redirects=False,
            ) as response:
                if not response.has_redirect_location:
                    return _picture(response)
                url = str(httpx.URL(url).join(response.headers["location"]))
        except (httpx.HTTPError, httpx.InvalidURL) as e:
            log.warning("Cover download failed for %s: %s", safe_log(url), safe_log(e))
            raise UpstreamError("Сайт с обложкой не отвечает") from e
    raise UpstreamError(_NOT_GIVEN)


def _picture(response: httpx.Response) -> tuple[bytes, str]:
    if response.status_code != 200:
        raise UpstreamStatusError(response.status_code)
    media_type = picture_type(response.headers.get("content-type"))
    if media_type is None:
        raise BadInputError(NOT_A_PICTURE)
    declared = response.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > MAX_COVER_SIZE:
        raise too_large("Файл обложки", int(declared), MAX_COVER_SIZE)
    content = bytearray()
    for chunk in response.iter_bytes():
        content += chunk
        if len(content) > MAX_COVER_SIZE:
            raise too_large("Файл обложки", None, MAX_COVER_SIZE)
    return bytes(content), media_type
