"""Сборка книг EPUB и FB2 для тестов обложки."""
import base64
import zipfile
from pathlib import Path

_CONTAINER = (
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles>'
    '<rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/>'
    "</rootfiles></container>"
)


def page(body: str) -> bytes:
    return (
        '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
        f"<head><title>T</title></head><body>{body}</body></html>"
    ).encode()


def make_epub(
    path: Path,
    files: dict[str, bytes],
    manifest: str,
    spine: str = "",
    metadata: str = "",
    guide: str = "",
) -> Path:
    """EPUB с описанием `OPS/book.opf`; имена `files` — от папки `OPS`."""
    opf = (
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0">'
        '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
        f"<dc:title>Книга</dc:title><dc:creator>Автор</dc:creator>{metadata}</metadata>"
        f"<manifest>{manifest}</manifest><spine>{spine}</spine><guide>{guide}</guide></package>"
    )
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("mimetype", "application/epub+zip")
        zf.writestr("META-INF/container.xml", _CONTAINER)
        zf.writestr("OPS/book.opf", opf)
        for name, content in files.items():
            zf.writestr(f"OPS/{name}", content)
    return path


FICTION_BOOK = ' xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"'


def make_fb2(
    path: Path, body: str, pictures: dict[str, bytes], coverpage: str = "", namespace: str = FICTION_BOOK, info: str = "",
) -> Path:
    binaries = "".join(
        f'<binary id="{name}" content-type="image/jpeg">{base64.b64encode(data).decode()}</binary>'
        for name, data in pictures.items()
    )
    path.write_text(
        '<?xml version="1.0" encoding="utf-8"?>'
        f'<FictionBook{namespace} xmlns:l="http://www.w3.org/1999/xlink">'
        f"<description><title-info><book-title>Книга</book-title>{coverpage}</title-info>{info}</description>"
        f"<body>{body}</body>{binaries}</FictionBook>",
        encoding="utf-8",
    )
    return path
