"""Embed cover images into book files (FB2, EPUB)."""
import base64
import zipfile
from collections.abc import Callable
from itertools import chain, count

from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree

from .covers.epub import EpubCover, EpubPackage, open_epub, resolve
from .covers.fb2 import attachments, cover_image, picture_id, read_fb2
from .covers.picture import SVG_MEDIA_TYPE
from .exceptions import BadInputError
from .zip_utils import safe_zip_read

FB_NS = "http://www.gribuser.ru/xml/fictionbook/2.0"
XLINK_NS = "http://www.w3.org/1999/xlink"
NS = {"fb": FB_NS}

_IMAGE_JPEG = "image/jpeg"


def embed_cover_fb2(source: str, cover_bytes: bytes, target: str) -> None:
    """Embed or replace a cover image in an FB2 file.

    Картинка, названная книгой, заменяется; не названа — добавляется новое вложение с разметкой обложки.
    """
    root = read_fb2(source)
    tree = root.getroottree()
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

    tree.write(target, xml_declaration=True, encoding="utf-8")


OPF_NS = "http://www.idpf.org/2007/opf"


def embed_cover_epub(source: str, cover_bytes: bytes, target: str) -> None:
    """Embed or replace a cover image in an EPUB file.

    Картинка, названная книгой, заменяется на своём месте. Рисунок SVG и картинка из начала текста остаются
    как есть: новая обложка добавляется файлом, и книга называет её вместо прежней.
    """
    with open_epub(source) as (zf, package):
        choice = EpubCover(package).choice
        item = package.item(choice.address) if choice is not None and choice.named else None
        if item is not None and item.picture_type != SVG_MEDIA_TYPE:
            item.element.set("media-type", _IMAGE_JPEG)
            cover_path = item.path
        else:
            cover_path = _name_new_cover(package)
        written = {
            package.opf_path: etree.tostring(package.opf, xml_declaration=True, encoding="utf-8"),
            cover_path: cover_bytes,
        }

        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as zf_out:
            for entry in zf.infolist():
                content = written.pop(entry.filename, None)
                zf_out.writestr(entry, safe_zip_read(zf, entry.filename) if content is None else content)
            for name, content in written.items():
                zf_out.writestr(name, content)


def _name_new_cover(package: EpubPackage) -> str:
    """Описание книги называет обложкой новый файл, прежние пометки сняты. Возвращает путь файла в архиве."""
    for item in package.items:
        if "cover-image" in item.properties:
            others = [name for name in item.properties if name != "cover-image"]
            if others:
                item.element.set("properties", " ".join(others))
            else:
                del item.element.attrib["properties"]
    for meta in package.metadata.findall("{*}meta[@name='cover']"):
        package.metadata.remove(meta)

    ids = {item.element.get("id") for item in package.items}
    item_id = _free_name("cover-image", lambda name: name in ids)
    href = _free_name("cover", lambda name: package.has_file(resolve(f"{name}.jpg", package.opf_path))) + ".jpg"
    etree.SubElement(
        package.manifest, f"{{{OPF_NS}}}item",
        {"id": item_id, "href": href, "media-type": _IMAGE_JPEG, "properties": "cover-image"},
    )
    etree.SubElement(package.metadata, f"{{{OPF_NS}}}meta", name="cover", content=item_id)
    return resolve(href, package.opf_path)


def _free_name(name: str, is_taken: Callable[[str], bool]) -> str:
    """`name`, а если занято — `name-2`, `name-3` и дальше."""
    return next(n for n in chain([name], (f"{name}-{i}" for i in count(2))) if not is_taken(n))


EMBEDDERS: dict[str, Callable[[str, bytes, str], None]] = {"fb2": embed_cover_fb2, "epub": embed_cover_epub}
"""Форматы, внутрь которых встраивается обложка: исходный файл, картинка JPEG, куда записать результат."""
