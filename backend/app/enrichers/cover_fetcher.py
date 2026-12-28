import logging

from ..covers.download import download_cover
from ..covers.picture import CoverPicture, read_cover
from ..logging_utils import safe as safe_log

log = logging.getLogger(__name__)


def fetch_cover(url: str) -> CoverPicture | None:
    """Обложка по адресу; None — не скачалась или обложкой быть не может."""
    try:
        return read_cover(*download_cover(url))
    except Exception as e:
        log.warning("Cover fetch failed for %s: %s", safe_log(url), safe_log(e))
        return None
