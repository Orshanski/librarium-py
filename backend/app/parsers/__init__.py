from collections.abc import Callable
from dataclasses import dataclass, field

from ..covers.picture import CoverPicture
from ..series_number import parse_series_number

_LANGUAGE_MAP: dict[str, str] = {
    "ru": "Русский",
    "русский": "Русский",
    "en": "English",
    "english": "English",
    "fr": "Français",
    "français": "Français",
    "pl": "Polski",
    "polski": "Polski",
}


_LANGUAGE_CODES: dict[str, str] = {
    name: key for key, name in _LANGUAGE_MAP.items() if key != name.lower()
}


def normalize_language(raw: str | None) -> str | None:
    if not raw:
        return None
    key = raw.strip().lower().split("-")[0]
    return _LANGUAGE_MAP.get(key, raw.strip())


def language_code(raw: str | None) -> str | None:
    """Код языка (`ru`, `en`) по значению из книги; None, если языка нет в словаре."""
    name = normalize_language(raw)
    return _LANGUAGE_CODES.get(name) if name else None


def series_number_in_file(text: str | None) -> float | None:
    """Номер в серии из сведений файла: ноль там пишут, когда номера нет."""
    return parse_series_number(text) or None


@dataclass
class ParsedMetadata:
    title: str = ""
    authors: list[str] = field(default_factory=list)
    series: str | None = None
    series_number: float | None = None
    description: str | None = None
    language: str | None = None
    genres: list[str] = field(default_factory=list)
    publisher: str | None = None
    pub_date: str | None = None
    isbn: str | None = None
    cover: CoverPicture | None = None


_PARSERS: dict[str, Callable[[str], ParsedMetadata]] = {}


def _init_parsers():
    from .fb2 import parse_fb2
    from .epub import parse_epub
    from .pdf import parse_pdf
    _PARSERS["fb2"] = parse_fb2
    _PARSERS["epub"] = parse_epub
    _PARSERS["pdf"] = parse_pdf


def parse_book(file_path: str, ext: str) -> ParsedMetadata:
    """Parse book file structure; повреждённый файл — DamagedBookError.
    Genre resolution happens in enrich_metadata(), not here."""
    if not _PARSERS:
        _init_parsers()
    return _PARSERS[ext.lower().lstrip(".")](file_path)
