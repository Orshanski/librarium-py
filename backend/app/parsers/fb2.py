from lxml import etree  # pyright: ignore[reportAttributeAccessIssue]  # lxml stubs miss etree
from ..covers.fb2 import TITLE_INFO, elements, find_cover, read_fb2, texts
from . import ParsedMetadata, normalize_language

_PUBLISH_INFO = "description/publish-info"


def _extract_title(tree: etree._Element) -> str:
    title = texts(tree, f"{TITLE_INFO}/book-title")
    return title[0] if title else ""


def _extract_authors(tree: etree._Element) -> list[str]:
    """Имя, отчество и фамилия через пробел, а без них — псевдоним. Пустые отбрасываются."""
    authors: list[str] = []
    for author in elements(tree, f"{TITLE_INFO}/author"):
        parts = [found[0] for name in ("first-name", "middle-name", "last-name") if (found := texts(author, name))]
        name = " ".join(parts or texts(author, "nickname")[:1])
        if name:
            authors.append(name)
    return authors


def _extract_series(tree: etree._Element) -> tuple[str | None, float | None]:
    """Серия из сведений о книге, а без неё — из сведений об издании."""
    seq = elements(tree, f"{TITLE_INFO}/sequence") or elements(tree, f"{_PUBLISH_INFO}/sequence")
    if not seq:
        return None, None
    series = seq[0].get("name", "") or None
    series_number: float | None = None
    num = seq[0].get("number", "")
    if num:
        try:
            series_number = float(num)
        except ValueError:
            pass
    return series, series_number


def _extract_genres(tree: etree._Element) -> list[str]:
    return [g.strip() for g in texts(tree, f"{TITLE_INFO}/genre") if g.strip()]


def _extract_language(tree: etree._Element) -> str | None:
    lang = texts(tree, f"{TITLE_INFO}/lang")
    return normalize_language(lang[0]) if lang else None


def _extract_annotation(tree: etree._Element) -> str | None:
    """Текст аннотации, каждый кусок с новой строки. None если annotation отсутствует."""
    annotation = elements(tree, f"{TITLE_INFO}/annotation")
    if not annotation:
        return None
    text_parts: list[str] = []
    for p in annotation[0].iter():
        if p.text:
            text_parts.append(p.text.strip())
        if p.tail:
            text_parts.append(p.tail.strip())
    return "\n".join(filter(None, text_parts))


def _extract_publisher(tree: etree._Element) -> str | None:
    pub = texts(tree, f"{_PUBLISH_INFO}/publisher")
    return pub[0] if pub else None


def _extract_pub_date(tree: etree._Element) -> str | None:
    """Дата из сведений о книге, а без неё — год издания."""
    dates = [date.get("value") for date in elements(tree, f"{TITLE_INFO}/date")]
    found = [date for date in dates if date is not None] or texts(tree, f"{_PUBLISH_INFO}/year")
    return found[0] if found else None


def _extract_isbn(tree: etree._Element) -> str | None:
    isbn = texts(tree, f"{_PUBLISH_INFO}/isbn")
    return isbn[0].strip() or None if isbn else None


def parse_fb2(file_path: str) -> ParsedMetadata:
    tree = read_fb2(file_path)
    meta = ParsedMetadata()
    meta.title = _extract_title(tree)
    meta.authors = _extract_authors(tree)
    meta.series, meta.series_number = _extract_series(tree)
    meta.genres = _extract_genres(tree)
    meta.language = _extract_language(tree)
    meta.description = _extract_annotation(tree)
    meta.publisher = _extract_publisher(tree)
    meta.pub_date = _extract_pub_date(tree)
    meta.isbn = _extract_isbn(tree)
    meta.cover = find_cover(tree)
    return meta
