import logging

import httpx

from ..covers.picture import stored_cover
from ..ssrf import is_safe_url
from ..logging_utils import safe as safe_log

log = logging.getLogger(__name__)

MAX_COVER_DOWNLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
TIMEOUT_SEC = 10.0
MAX_REDIRECTS = 5


def _follow_redirect(response: httpx.Response, current_url: str) -> str | None:
    """Extract and resolve the redirect target URL from a response.

    Returns the absolute next URL, or None if Location header is missing.
    """
    location = response.headers.get("location", "")
    if not location:
        log.warning("Redirect without Location header: %s", safe_log(str(current_url)))
        return None
    return str(httpx.URL(current_url).join(location))


def _check_size_header(response: httpx.Response, url: str) -> bool:
    """Check Content-Length header against the download cap before streaming.

    Returns True if the size is acceptable (or header is absent/malformed).
    Returns False if Content-Length exceeds MAX_COVER_DOWNLOAD_BYTES.
    """
    size_hdr = response.headers.get("content-length")
    if not size_hdr:
        return True
    try:
        if int(size_hdr) > MAX_COVER_DOWNLOAD_BYTES:
            log.warning(
                "Cover too large (Content-Length=%s) for %s",
                safe_log(str(size_hdr)), safe_log(str(url)),
            )
            return False
    except ValueError:
        pass  # ignore malformed Content-Length
    return True


def _picture_type(response: httpx.Response, url: str) -> str | None:
    """Content-Type ответа; None — его нет или это не картинка."""
    content_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
    if not content_type:
        log.warning("Missing content-type header for %s", safe_log(str(url)))
        return None
    if not content_type.startswith("image/"):
        log.warning(
            "Unsupported content-type for %s: %s",
            safe_log(str(url)), safe_log(str(content_type)),
        )
        return None
    return content_type


def _stream_with_cap(response: httpx.Response, url: str) -> bytes | None:
    """Stream response body, enforcing MAX_COVER_DOWNLOAD_BYTES cap.

    Returns accumulated bytes on success, or None if the cap is exceeded.
    """
    chunks: list[bytes] = []
    total = 0
    for chunk in response.iter_bytes():
        total += len(chunk)
        if total > MAX_COVER_DOWNLOAD_BYTES:
            log.warning(
                "Cover too large (streamed %d bytes) for %s",
                int(total), safe_log(str(url)),
            )
            return None
        chunks.append(chunk)
    return b"".join(chunks)


def _attempt(current_url: str) -> tuple[str | None, tuple[bytes, str] | None]:
    """One HTTP hop: GET, handle redirect/success/fail.

    Returns:
        (next_url, None) — redirect to next_url (caller does continue); next_url may be
            None if Location header is missing, which caller treats as fail.
        (None, (cover, ext)) — success
        (None, None) — any fail (HTTP error, missing/bad Content-Length, unsupported
            content-type, stream cap exceeded, not a picture, or exception)
    """
    try:
        with httpx.stream("GET", current_url, timeout=TIMEOUT_SEC, follow_redirects=False) as response:
            if response.is_redirect:
                next_url = _follow_redirect(response, current_url)
                return (next_url, None)

            response.raise_for_status()

            if not _check_size_header(response, current_url):
                return (None, None)

            media_type = _picture_type(response, current_url)
            if media_type is None:
                return (None, None)

            body = _stream_with_cap(response, current_url)
            if body is None:
                return (None, None)

            cover, ext = stored_cover(body, media_type)
            return (None, (cover, ext) if cover and ext else None)
    except Exception as e:
        log.warning(
            "Cover fetch failed for %s: %s",
            safe_log(str(current_url)), safe_log(e),
        )
        return (None, None)


def fetch_cover(url: str) -> tuple[bytes | None, str | None]:
    """Download image from URL. Returns (bytes, ext) or (None, None) on failure.

    Redirects are followed manually with SSRF check on every hop, so a public
    URL that redirects to an internal IP gets rejected.
    """
    if not url or not url.startswith(("http://", "https://")):
        return None, None

    current_url = url
    for _ in range(MAX_REDIRECTS + 1):
        # SSRF check on every hop (initial URL + each redirect target)
        if not is_safe_url(current_url):
            return None, None

        next_url, result = _attempt(current_url)
        if result is not None:
            return result
        if next_url is None:
            return None, None
        current_url = next_url

    log.warning("Too many redirects starting from %s", safe_log(str(url)))
    return None, None
