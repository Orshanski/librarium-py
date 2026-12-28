"""Каталог OPDS 2.0: ленты поверх сервисов каталога сайта."""
import math
import sqlite3
from typing import Any, get_args
from urllib.parse import urlencode

from ..book_formats import file_extension, format_extension
from ..config.sort import SORT_CONFIG
from ..covers.picture import COVER_MEDIA_TYPES
from ..dal import books as books_dal
from ..dtos.book_card import BookCardItem
from ..dtos.books import PublicationRow
from ..dtos.catalog import OpdsSort
from ..parsers import language_code
from . import (
    authors_service, book_service, cover_service, filters_service, search_service, series_service,
    tags_service,
)
from .download_service import media_type_for

FEED_TYPE = "application/opds+json"
AUTH_DOCUMENT_TYPE = "application/opds-authentication+json"
_PAGE_SIZE = 50
_SEARCH_LIMIT = 50
_BOOKS_SORTS: tuple[OpdsSort, ...] = get_args(OpdsSort)
_DEFAULT_SORT: OpdsSort = "addedDesc"
_CATALOG_TITLE = "Librarium"
_CATALOG_IDENTIFIER = "urn:librarium:main"
_ACQUISITION = "http://opds-spec.org/acquisition"

Feed = dict[str, Any]


def auth_document(document_url: str) -> dict[str, Any]:
    return {
        "id": document_url,
        "title": _CATALOG_TITLE,
        "authentication": [{
            "type": "http://opds-spec.org/auth/oauth/password",
            "links": [{"rel": "authenticate", "href": "/opds/token", "type": "application/json"}],
            "labels": {"login": "Имя пользователя", "password": "Пароль"},
        }],
    }


def _href(path: str, **params: Any) -> str:
    query = urlencode({k: v for k, v in params.items() if v is not None})
    return f"{path}?{query}" if query else path


def _nav(href: str, title: str, count: int | None = None) -> dict[str, Any]:
    link: dict[str, Any] = {"href": href, "title": title, "type": FEED_TYPE}
    if count is not None:
        link["properties"] = {"numberOfItems": count}
    return link


def _feed(title: str, self_href: str, **body: Any) -> Feed:
    """Лента с заголовком и ссылкой self; пустые коллекции не отдаются,
    а без единой коллекции лента получает пустой список групп."""
    feed: Feed = {
        "metadata": {"title": title},
        "links": [{"rel": "self", "href": self_href, "type": FEED_TYPE}],
    }
    collections = {k: v for k, v in body.items() if v}
    if not any(k in collections for k in ("navigation", "publications", "groups")):
        collections["groups"] = []
    feed.update(collections)
    return feed


def _group(title: str, **collection: list) -> list[dict[str, Any]]:
    """Группа из одной коллекции; пустая группа не отдаётся."""
    [(key, items)] = collection.items()
    return [{"metadata": {"title": title}, key: items}] if items else []


# --- Запись о книге ---

def _modified(updated_at: str) -> str:
    return updated_at.replace(" ", "T") + "Z"


def _publication(row: PublicationRow) -> dict[str, Any] | None:
    book_id = row["id"]
    links = []
    for f in row["files"]:
        link: dict[str, Any] = {
            "rel": _ACQUISITION,
            "href": _href(f"/opds/books/{book_id}/download", format=format_extension(f.format)),
            "type": media_type_for(f.format),
        }
        if f.file_size is not None:
            link["size"] = f.file_size
        links.append(link)
    if not links:
        return None

    metadata: dict[str, Any] = {"title": row["title"], "modified": _modified(row["updated_at"])}
    authors = []
    for a in row["authors"]:
        author: dict[str, Any] = {"name": a.name}
        if a.sort_name:
            author["sortAs"] = a.sort_name
        author["links"] = [{"href": f"/opds/authors/{a.id}", "type": FEED_TYPE}]
        authors.append(author)
    if authors:
        metadata["author"] = authors
    if row["series"] is not None:
        series: dict[str, Any] = {"name": row["series"].name}
        if row["series_number"] is not None:
            series["position"] = row["series_number"]
        series["links"] = [{"href": f"/opds/series/{row['series'].id}", "type": FEED_TYPE}]
        metadata["belongsTo"] = {"series": [series]}
    if row["tags"]:
        metadata["subject"] = [
            {"name": t.name, "links": [{"href": f"/opds/genres/{t.id}", "type": FEED_TYPE}]}
            for t in row["tags"]
        ]
    language = language_code(row["language"])
    if language:
        metadata["language"] = language
    for key, value in (
        ("publisher", row["publisher"]),
        ("description", row["description"]),
        ("published", row["pub_date"]),
        ("identifier", f"urn:isbn:{row['isbn']}" if row["isbn"] else None),
    ):
        if value:
            metadata[key] = value

    publication: dict[str, Any] = {"metadata": metadata, "links": links}
    if row["cover_path"]:
        t = row["updated_at"]
        ext = file_extension(row["cover_path"])
        thumb: dict[str, Any] = {"href": _href(f"/opds/covers/{book_id}", t=t), "type": "image/jpeg"}
        full: dict[str, Any] = {"href": _href(f"/opds/covers/{book_id}", full=1, t=t),
                                "type": COVER_MEDIA_TYPES.get(ext, "image/jpeg")}
        size = cover_service.cover_size(row["cover_path"])
        if size is not None:
            thumb["width"], thumb["height"] = cover_service.thumb_size(*size)
            full["width"], full["height"] = size
        publication["images"] = [thumb, full]
    return publication


def _publications(db: sqlite3.Connection, cards: list[BookCardItem]) -> list[dict[str, Any]]:
    """Записи о книгах в порядке списка сайта. Книга без файлов не отдаётся:
    запись OPDS обязана нести ссылку на скачивание."""
    rows = books_dal.get_publication_rows(db, [c.id for c in cards])
    publications = (_publication(rows[c.id]) for c in cards if c.id in rows)
    return [p for p in publications if p is not None]


# --- Листание ---

def _paged_feed(
    db: sqlite3.Connection,
    title: str,
    path: str,
    params: dict[str, Any],
    page: int,
    cards: list[BookCardItem],
    has_more: bool,
    **extra: Any,
) -> Feed:
    def page_href(n: int) -> str:
        return _href(path, **params, page=n if n > 1 else None)

    feed = _feed(title, page_href(page), publications=_publications(db, cards), **extra)
    feed["metadata"].update(itemsPerPage=_PAGE_SIZE, currentPage=page)
    feed["links"].append({"rel": "first", "href": page_href(1), "type": FEED_TYPE})
    if page > 1:
        feed["links"].append({"rel": "previous", "href": page_href(page - 1), "type": FEED_TYPE})
    if has_more:
        feed["links"].append({"rel": "next", "href": page_href(page + 1), "type": FEED_TYPE})
    return feed


# --- Ленты ---

def root_feed() -> Feed:
    feed = _feed(_CATALOG_TITLE, "/opds/", navigation=[
        _nav("/opds/books", "Все книги"),
        _nav("/opds/authors", "Авторы"),
        _nav("/opds/series", "Серии"),
        _nav("/opds/genres", "Жанры"),
    ])
    feed["metadata"]["identifier"] = _CATALOG_IDENTIFIER
    feed["links"].append(
        {"rel": "search", "href": "/opds/search{?query}", "type": FEED_TYPE, "templated": True}
    )
    return feed


def books_feed(
    db: sqlite3.Connection,
    user_id: int,
    sort: OpdsSort,
    author: int | None,
    series: int | None,
    genre: int | None,
    language: str | None,
    page: int,
) -> Feed:
    """Все книги с фильтрами, как в каталоге сайта: в каждом фильтре одно значение,
    варианты фильтра — значения, которые есть среди книг при остальных фильтрах."""
    chosen: dict[str, Any] = {"author": author, "series": series, "genre": genre, "language": language}
    params = {"sort": sort if sort != _DEFAULT_SORT else None, **chosen}
    selection: dict[str, Any] = dict(
        author_ids=[author] if author is not None else None,
        tag_ids=[genre] if genre is not None else None,
        series_ids=[series] if series is not None else None,
        language=[language] if language else None,
    )
    listing = book_service.list_books(
        db, user_id, sort=sort, cursor=(page - 1) * _PAGE_SIZE, page_size=_PAGE_SIZE, **selection,
    )
    filters = filters_service.build_catalog_filters(**selection)

    def facet(title: str, active: bool, **change: Any) -> dict[str, Any]:
        link: dict[str, Any] = {"href": _href("/opds/books", **{**params, **change}),
                                "title": title, "type": FEED_TYPE}
        if active:
            link["rel"] = "self"
        return link

    def choice(title: str, param: str, options: list[tuple[Any, str]]) -> dict[str, Any]:
        current = chosen[param]
        links = [facet("Все", current is None, **{param: None})] + [
            facet(name, value == current, **{param: value}) for value, name in options
        ]
        return {"metadata": {"title": title}, "links": links}

    labels = SORT_CONFIG["labels"]
    sort_links = [
        facet(labels[key], key == sort, sort=key if key != _DEFAULT_SORT else None) for key in _BOOKS_SORTS
    ]
    authors = filters_service.list_author_options(db, user_id, filters).authors
    series_options = filters_service.list_series_options(db, user_id, filters).series
    tags = filters_service.list_tag_options(db, user_id, filters).tags
    languages = filters_service.list_language_options(db, user_id, filters).languages
    return _paged_feed(
        db, "Все книги", "/opds/books", params, page, listing.books, listing.has_more,
        facets=[
            {"metadata": {"title": "Сортировка"}, "links": sort_links},
            choice("Автор", "author", [(a["id"], a["name"]) for a in authors]),
            choice("Серия", "series", [(s["id"], s["name"]) for s in series_options]),
            choice("Жанр", "genre", [(t["id"], t["name"]) for t in tags]),
            choice("Язык", "language", [(lang["name"], lang["name"]) for lang in languages]),
        ],
    )


def authors_feed(db: sqlite3.Connection, user_id: int) -> Feed:
    authors = authors_service.list_authors(db, user_id, tag_ids=None, language=None).authors
    return _feed("Авторы", "/opds/authors", navigation=[
        _nav(f"/opds/authors/{a['id']}", a["name"], a["book_count"]) for a in authors
    ])


def author_feed(db: sqlite3.Connection, user_id: int, author_id: int) -> Feed:
    """Страница автора — та же раскладка, что в вебе: каждая серия со своими книгами по номеру,
    затем книги вне серий. frontend/src/components/author-detail.tsx"""
    detail = authors_service.get_author(db, author_id, user_id)
    by_series: dict[str, list] = {}
    standalone = []
    for book in detail.books:
        if book.series is not None:
            by_series.setdefault(book.series.name, []).append(book)
        else:
            standalone.append(book)
    groups = []
    for name, books in by_series.items():
        # Без номера — впереди, как в get_series_books.sql.
        books.sort(key=lambda b: -math.inf if b.series_number is None else b.series_number)
        groups += _group(name, publications=_publications(db, books))
    groups += _group("Вне серий", publications=_publications(db, standalone))
    return _feed(detail.author["name"], f"/opds/authors/{author_id}", groups=groups)


def series_list_feed(db: sqlite3.Connection, user_id: int) -> Feed:
    series = series_service.list_series(db, user_id, author_ids=None, tag_ids=None, language=None).series
    return _feed("Серии", "/opds/series", navigation=[
        _nav(f"/opds/series/{s['id']}", s["name"], s["book_count"]) for s in series
    ])


def series_feed(db: sqlite3.Connection, user_id: int, series_id: int) -> Feed:
    detail = series_service.get_series(db, series_id, user_id)
    return _feed(detail.series["name"], f"/opds/series/{series_id}",
                 publications=_publications(db, detail.books))


def genres_feed(db: sqlite3.Connection) -> Feed:
    tags = sorted(tags_service.tag_cloud(db, None).tags, key=lambda t: t["name"].casefold())
    return _feed("Жанры", "/opds/genres", navigation=[
        _nav(f"/opds/genres/{t['id']}", t["name"], t["book_count"]) for t in tags
    ])


def genre_feed(db: sqlite3.Connection, user_id: int, tag_id: int, page: int) -> Feed:
    name = tags_service.get_tag_name(db, tag_id)
    listing = book_service.list_books(
        db, user_id, sort=SORT_CONFIG["catalog"]["default"], cursor=(page - 1) * _PAGE_SIZE,
        page_size=_PAGE_SIZE, author_ids=None, tag_ids=[tag_id], series_ids=None, language=None,
    )
    return _paged_feed(db, name, f"/opds/genres/{tag_id}", {}, page, listing.books, listing.has_more)


def search_feed(db: sqlite3.Connection, user_id: int, query: str) -> Feed:
    result = search_service.search(db, query, _SEARCH_LIMIT, user_id=user_id)
    q = query.strip()
    return _feed(f"Поиск: {q}" if q else "Поиск", _href("/opds/search", query=q or None), groups=[
        *_group("Авторы", navigation=[
            _nav(f"/opds/authors/{a['id']}", a["name"], a["book_count"]) for a in result.authors
        ]),
        *_group("Серии", navigation=[
            _nav(f"/opds/series/{s['id']}", s["name"], s["book_count"]) for s in result.series
        ]),
        *_group("Книги", publications=_publications(db, result.books)),
    ])
