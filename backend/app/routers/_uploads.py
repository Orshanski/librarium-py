"""Присланный файл в памяти."""
from fastapi import UploadFile

from ..file_size import too_large


async def read_upload(file: UploadFile, what: str, limit: int) -> bytes:
    """Содержимое файла; больше `limit` — отказ до чтения, `what` — как назвать файл человеку."""
    file.file.seek(0, 2)
    size = file.file.tell()
    file.file.seek(0)
    if size > limit:
        raise too_large(what, size, limit)
    return await file.read()
