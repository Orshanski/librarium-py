"""Embed cover images into book files (FB2, EPUB)."""
import base64
import logging
import os
import sqlite3
import tempfile
import zipfile
from collections.abc import Callable
from itertools import chain, count
from pathlib import Path

from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree

from . import xml_safe
from .config import LIBRARY_DIR
from .covers.epub import EpubCover, EpubPackage, resolve
from .covers.fb2 import attachments, cover_image, picture_id
from .covers.picture import SVG_MEDIA_TYPE, to_jpeg
from .exceptions import BadInputError
from .logging_utils import safe as safe_log
from .zip_utils import safe_zip_read

log = logging.getLogger("librarium.cover_embedder")

FB_NS = "http://www.gribuser.ru/xml/fictionbook/2.0"
XLINK_NS = "http://www.w3.org/1999/xlink"
NS = {"fb": FB_NS}

_IMAGE_JPEG = "image/jpeg"

# CodeQL py/path-injection barrier: canonical LIBRARY_DIR root (см. backend/CLAUDE.md).
_LIBRARY_ROOT = os.path.realpath(str(LIBRARY_DIR))
_LIBRARY_ROOT_PREFIX = _LIBRARY_ROOT + os.sep


def embed_cover_fb2(file_path: Path, cover_bytes: bytes) -> None:
    """Embed or replace a cover image in an FB2 file.

    Картинка, названная книгой, заменяется; не названа — добавляется новое вложение с разметкой обложки.
    """
    tree = xml_safe.parse(file_path)
    root = tree.getroot()
    binaries = attachments(root)

    image = cover_image(root)
    cover_id = picture_id(image) if image is not None else ""
    if not cover_id:
        if image is None:
            title_info = tree.xpath("/fb:FictionBook/fb:description/fb:title-info", namespaces=NS)
            if not title_info:
                raise BadInputError("FB2 file has no <title-info> element")
            coverpage = etree.SubElement(title_info[0], f"{{{FB_NS}}}coverpage")
            image = etree.SubElement(coverpage, f"{{{FB_NS}}}image")
        cover_id = _free_name("cover", lambda name: name in binaries)
        image.set(f"{{{XLINK_NS}}}href", f"#{cover_id}")

    binary = binaries.get(cover_id)
    if binary is None:
        binary = etree.SubElement(root, f"{{{FB_NS}}}binary", id=cover_id)
    binary.set("content-type", _IMAGE_JPEG)
    binary.text = base64.b64encode(cover_bytes).decode("ascii")

    tree.write(str(file_path), xml_declaration=True, encoding="utf-8")


OPF_NS = "http://www.idpf.org/2007/opf"


def embed_cover_epub(file_path: Path, cover_bytes: bytes) -> None:
    """Embed or replace a cover image in an EPUB file.

    Картинка, названная книгой, заменяется на своём месте. Рисунок SVG и картинка из начала текста остаются
    как есть: новая обложка добавляется файлом, и книга называет её вместо прежней.
    """
    with zipfile.ZipFile(str(file_path), "r") as zf:
        package = EpubPackage(zf)
        choice = EpubCover(package).choice
        item = package.item(choice.address) if choice is not None and choice.named else None
        if item is not None and item.media_type != SVG_MEDIA_TYPE:
            item.element.set("media-type", _IMAGE_JPEG)
            cover_path = item.path
        else:
            cover_path = _name_new_cover(package)
        written = {
            package.opf_path: etree.tostring(package.opf, xml_declaration=True, encoding="utf-8"),
            cover_path: cover_bytes,
        }

        # Rebuild ZIP: we must rewrite the entire archive
        tmp_fd, tmp_path = tempfile.mkstemp(suffix=".epub", dir=str(file_path.parent))
        os.close(tmp_fd)
        try:
            with zipfile.ZipFile(tmp_path, "w", zipfile.ZIP_DEFLATED) as zf_out:
                for entry in zf.infolist():
                    content = written.pop(entry.filename, None)
                    zf_out.writestr(entry, safe_zip_read(zf, entry.filename) if content is None else content)
                for name, content in written.items():
                    zf_out.writestr(name, content)

            os.replace(tmp_path, str(file_path))
        except Exception:
            os.unlink(tmp_path)
            raise


def _name_new_cover(package: EpubPackage) -> str:
    """Описание книги называет обложкой новый файл, прежние пометки сняты. Возвращает путь файла в архиве."""
    for item in package.items:
        if "cover-image" in item.properties:
            others = [name for name in item.properties if name != "cover-image"]
            if others:
                item.element.set("properties", " ".join(others))
            else:
                del item.element.attrib["properties"]
    metadata = package.opf.find("{*}metadata")
    for meta in metadata.findall("{*}meta[@name='cover']"):
        metadata.remove(meta)

    ids = {item.element.get("id") for item in package.items}
    item_id = _free_name("cover-image", lambda name: name in ids)
    href = _free_name("cover", lambda name: package.has_file(resolve(f"{name}.jpg", package.opf_path))) + ".jpg"
    etree.SubElement(
        package.opf.find("{*}manifest"), f"{{{OPF_NS}}}item",
        {"id": item_id, "href": href, "media-type": _IMAGE_JPEG, "properties": "cover-image"},
    )
    etree.SubElement(metadata, f"{{{OPF_NS}}}meta", name="cover", content=item_id)
    return resolve(href, package.opf_path)


def _free_name(name: str, is_taken: Callable[[str], bool]) -> str:
    """`name`, а если занято — `name-2`, `name-3` и дальше."""
    return next(n for n in chain([name], (f"{name}-{i}" for i in count(2))) if not is_taken(n))


def embed_cover(db: sqlite3.Connection, book_id: int) -> None:
    """Orchestrator: find cover on disk, convert to JPEG, embed into all book files."""
    from .dal.books import get_book_files, update_book_file_size

    # CodeQL py/path-injection barrier (см. backend/CLAUDE.md).
    book_dir_str = os.path.normpath(os.path.join(_LIBRARY_ROOT, str(int(book_id))))
    if not book_dir_str.startswith(_LIBRARY_ROOT_PREFIX):
        raise BadInputError(f"Path escapes allowed root: {book_dir_str}")
    book_dir = Path(book_dir_str)
    if not book_dir.is_dir():
        log.warning("Book directory not found: %s", safe_log(str(book_dir)))
        return

    # Find cover file
    cover_file = None
    for f in os.listdir(str(book_dir)):
        if f.startswith("cover.") and "bak" not in f:
            cover_file = f
            break

    if cover_file is None:
        log.warning("No cover file found for book %d", int(book_id))
        return

    cover_bytes = (book_dir / cover_file).read_bytes()
    jpeg_bytes = to_jpeg(cover_bytes)

    from .services.book_file_writer import _safe_ext

    files = get_book_files(db, book_id)
    for bf in files:
        fmt = bf["format"].upper()
        # Defense-in-depth: format из DB row, в normal flow это FB2/EPUB/PDF
        # (валидируется через _safe_ext при upload), но если когда-то проскочит
        # кривое значение через bug — путь поедет за пределы LIBRARY_DIR.
        try:
            ext_safe = _safe_ext(fmt.lower())
        except BadInputError:
            log.warning(
                "Skipping book %d with invalid format %s",
                int(book_id), safe_log(str(fmt)),
            )
            continue
        file_path_str = os.path.normpath(
            os.path.join(_LIBRARY_ROOT, str(int(book_id)), f"book.{ext_safe}")
        )
        if not file_path_str.startswith(_LIBRARY_ROOT_PREFIX):
            raise BadInputError(f"Path escapes allowed root: {file_path_str}")
        file_path = Path(file_path_str)
        if not file_path.exists():
            log.warning("File not found: %s", safe_log(str(file_path)))
            continue
        if fmt == "FB2":
            log.info("Embedding cover into FB2: %s", safe_log(str(file_path)))
            embed_cover_fb2(file_path, jpeg_bytes)
        elif fmt == "EPUB":
            log.info("Embedding cover into EPUB: %s", safe_log(str(file_path)))
            embed_cover_epub(file_path, jpeg_bytes)
        else:
            log.debug("Skipping format %s for book %d", safe_log(str(fmt)), int(book_id))
            continue
        # Файл переписан — размер в карточке должен совпадать с тем, что отдаёт скачивание.
        update_book_file_size(db, bf["id"], os.path.getsize(file_path))
