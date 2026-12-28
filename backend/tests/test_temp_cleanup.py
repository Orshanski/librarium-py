"""Загруженные файлы, ещё не попавшие в книгу."""
import os
import time

import pytest

from app.covers.picture import CoverPicture
from app.exceptions import BadInputError
from app.services import temp_cleanup
from app.services.temp_cleanup import (
    TempBook, TempCover, cleanup_old_uploads, delete_temp_files, find_temp_cover, save_temp_book, save_temp_cover,
    temp_book, temp_cover,
)


@pytest.fixture(autouse=True)
def uploads(tmp_path, monkeypatch):
    folder = tmp_path.resolve()
    monkeypatch.setattr(temp_cleanup, "UPLOADS_DIR", folder)
    return folder


def _make_old(path) -> None:
    old = time.time() - 7200
    os.utime(path, (old, old))


def test_saved_files_are_found_by_their_number(uploads):
    save_temp_book("abc123", "epub", b"book")
    save_temp_cover("abc123", CoverPicture(b"cover", "png"))
    assert temp_book("abc123") == TempBook(str(uploads / "abc123.epub"), "epub")
    assert temp_cover("abc123") == TempCover(str(uploads / "abc123-cover.png"), "png")


def test_missing_files():
    assert find_temp_cover("missing") is None
    with pytest.raises(BadInputError, match="Файл больше не хранится на сервере"):
        temp_book("missing")
    with pytest.raises(BadInputError, match="Новая обложка больше не хранится на сервере"):
        temp_cover("missing")


def test_new_cover_takes_the_place_of_the_previous(uploads):
    save_temp_cover("2", CoverPicture(b"first", "jpg"))
    save_temp_cover("2", CoverPicture(b"second", "png"))
    assert [p.name for p in uploads.iterdir()] == ["2-cover.png"]


def test_delete_removes_book_and_cover_of_this_number_only(uploads):
    for name in ("abc123.fb2", "abc123-cover.jpg", "other456.fb2"):
        (uploads / name).write_bytes(b"x")
    delete_temp_files("abc123")
    delete_temp_files("abc123")
    assert [p.name for p in uploads.iterdir()] == ["other456.fb2"]


def test_number_leading_out_of_uploads_is_refused():
    with pytest.raises(BadInputError, match="Path escapes allowed root"):
        temp_book("../evil")


def test_old_files_are_removed_and_fresh_kept(uploads):
    for name in ("old-cover.jpg", "fresh-cover.jpg"):
        (uploads / name).write_bytes(b"x")
    _make_old(uploads / "old-cover.jpg")
    assert cleanup_old_uploads() == 1
    assert [p.name for p in uploads.iterdir()] == ["fresh-cover.jpg"]


def test_cleaning_without_the_folder(uploads, monkeypatch):
    monkeypatch.setattr(temp_cleanup, "UPLOADS_DIR", uploads / "does-not-exist")
    assert cleanup_old_uploads() == 0


def test_cleaning_ignores_folders(uploads):
    (uploads / "old_subdir").mkdir()
    _make_old(uploads / "old_subdir")
    assert cleanup_old_uploads() == 0
    assert (uploads / "old_subdir").exists()
