"""Safe ZIP reading — guard against zip-bomb (decompression) attacks.

A ZIP entry's compressed size is bounded by the upload limit, but its
*uncompressed* size is not: a high-ratio DEFLATE entry can be a few KB on
disk yet expand to gigabytes in memory when read, killing the process (OOM).

``safe_zip_read`` checks the declared uncompressed size (``ZipInfo.file_size``,
read from the central directory — no decompression) against a ceiling before
calling ``ZipFile.read``. Every read from an untrusted archive should go
through this helper instead of a bare ``zf.read``.
"""
import zipfile
import zlib
from pathlib import Path
from typing import IO

from . import config
from .file_size import too_large


# Чем, кроме BadZipFile, zipfile отвечает на испорченный архив. ValueError — испорчены имена
# или адреса файлов, RuntimeError — файл зашифрован или сжат неизвестным способом.
_UNREADABLE = (zlib.error, EOFError, RuntimeError, ValueError)


def open_zip(archive: str | Path | IO[bytes]) -> zipfile.ZipFile:
    """Открыть архив; нечитаемый — ``zipfile.BadZipFile``."""
    try:
        return zipfile.ZipFile(archive)
    except _UNREADABLE as e:
        raise zipfile.BadZipFile(f"Cannot open archive: {e}") from e


def safe_zip_read(zf: zipfile.ZipFile, name: str, max_size: int | None = None) -> bytes:
    """Read a ZIP entry, rejecting it if its uncompressed size exceeds ``max_size``.

    ``max_size`` defaults to ``config.MAX_BOOK_SIZE``, read at call time (not bound
    at import) so the ceiling stays patchable in tests and follows config changes.

    Raises ``BadInputError`` (→ HTTP 400) on oversize and ``zipfile.BadZipFile``
    on unreadable data. Missing entries propagate ``KeyError``, identical to
    ``zipfile.ZipFile.read``.
    """
    if max_size is None:
        max_size = config.MAX_BOOK_SIZE
    info = zf.getinfo(name)
    if info.file_size > max_size:
        raise too_large(f"Файл в архиве {name}", info.file_size, max_size)
    try:
        return zf.read(name)
    except _UNREADABLE as e:
        raise zipfile.BadZipFile(f"Cannot read {name}: {e}") from e
