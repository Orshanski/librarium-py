import logging
from pathlib import Path

import pymupdf

from ..exceptions import BadInputError
from ..logging_utils import safe as safe_log
from . import DAMAGED_BOOK, ParsedMetadata

log = logging.getLogger(__name__)


def parse_pdf(file_path: str) -> ParsedMetadata:
    """Название — имя файла: остальное о PDF узнаёт enrich_pdf."""
    try:
        with pymupdf.open(file_path, filetype="pdf") as doc:
            is_readable = doc.needs_pass or doc.page_count > 0
    except pymupdf.FileDataError as e:
        log.warning("Cannot open PDF: %s", safe_log(e))
        is_readable = False
    if not is_readable:
        raise BadInputError(DAMAGED_BOOK)
    return ParsedMetadata(title=Path(file_path).stem)
