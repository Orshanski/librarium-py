"""Unit-тесты для book_file_writer helpers."""
import os
from contextlib import ExitStack

import pytest

from app.exceptions import BadInputError
from app.services import book_file_writer
from app.services.book_file_writer import (
    TempBook,
    book_dir_and_dst,
    place_books,
    register_and_linearize,
    taken_formats,
    temp_books,
)


class TestBookDirAndDst:
    def test_creates_dir_and_returns_paths(self, tmp_path, monkeypatch):
        from app.services import book_file_writer
        monkeypatch.setattr(book_file_writer, "LIBRARY_DIR", tmp_path)
        book_dir, dst = book_dir_and_dst(book_id=42, ext="epub")
        assert book_dir == str(tmp_path / "42")
        assert dst == str(tmp_path / "42" / "book.epub")
        assert (tmp_path / "42").is_dir()

    def test_existing_dir_not_recreated(self, tmp_path, monkeypatch):
        from app.services import book_file_writer
        monkeypatch.setattr(book_file_writer, "LIBRARY_DIR", tmp_path)
        (tmp_path / "42").mkdir()
        (tmp_path / "42" / "marker.txt").write_bytes(b"preserved")
        book_dir_and_dst(book_id=42, ext="pdf")
        assert (tmp_path / "42" / "marker.txt").read_bytes() == b"preserved"


class TestTakenFormats:
    """Baseline: у книги 1 есть FB2 и нет EPUB (см. seed.py)."""
    BOOKS = [TempBook("a.fb2", "fb2"), TempBook("a.epub", "epub")]

    def test_only_formats_of_the_book(self, db):
        # Ловит ответ «заняты все присланные», когда у книги занят только один.
        assert taken_formats(db, 1, self.BOOKS) == ["FB2"]

    def test_format_being_deleted_is_free(self, db):
        assert taken_formats(db, 1, self.BOOKS, freed=["FB2"]) == []


class TestTempBooks:
    def test_file_outside_uploads_is_refused(self, monkeypatch):
        monkeypatch.setattr(book_file_writer, "find_temp_file", lambda _temp_id: "../evil.epub")
        with pytest.raises(BadInputError, match="Path escapes allowed root"):
            temp_books(["badtemp"])


class TestPlaceBooks:
    def test_destination_outside_library_is_refused(self, db, monkeypatch, tmp_path):
        src = tmp_path / "safe.epub"
        src.write_bytes(b"epub")
        outside = tmp_path / "book.epub"
        monkeypatch.setattr(book_file_writer, "book_dir_and_dst", lambda _book_id, _ext: (str(tmp_path), str(outside)))
        with pytest.raises(BadInputError, match="Path escapes allowed root"), ExitStack() as stack:
            place_books(db, 1, [TempBook(str(src), "epub")], stack)
        assert not outside.exists()


class TestRegisterAndLinearize:
    def test_non_pdf_registers_without_linearize(self, db, tmp_path, monkeypatch):
        from app import config
        from app.services import book_file_writer
        monkeypatch.setattr(config, "LIBRARY_DIR", tmp_path)
        book_dir = tmp_path / "1"
        book_dir.mkdir()
        dst = str(book_dir / "book.epub")
        with open(dst, "wb") as f:
            f.write(b"fake epub content")

        # Следим что linearize не вызывается на non-pdf.
        called = []
        monkeypatch.setattr(
            book_file_writer, "linearize_pdf_in_place",
            lambda p: called.append(p),
        )
        size = register_and_linearize(db, book_id=1, dst=dst, ext="epub")
        assert size == len(b"fake epub content")
        assert called == []

        from app.dal.books import get_book_file
        row = get_book_file(db, 1, "EPUB")
        assert row is not None

    def test_pdf_size_measured_after_linearize(self, db, tmp_path, monkeypatch):
        """Size измеряется ПОСЛЕ linearize — linearize меняет размер PDF."""
        from app import config
        from app.services import book_file_writer
        monkeypatch.setattr(config, "LIBRARY_DIR", tmp_path)
        book_dir = tmp_path / "1"
        book_dir.mkdir()
        dst = str(book_dir / "book.pdf")
        with open(dst, "wb") as f:
            f.write(b"original pdf content")

        def fake_linearize(path):
            # Симулируем что linearize меняет размер.
            with open(path, "wb") as f:
                f.write(b"linearized (different length)")

        monkeypatch.setattr(
            book_file_writer, "linearize_pdf_in_place", fake_linearize,
        )
        size = register_and_linearize(db, book_id=1, dst=dst, ext="pdf")
        assert size == len(b"linearized (different length)")

    def test_dal_failure_leaves_file_on_disk(self, db, tmp_path, monkeypatch):
        """Rollback — забота caller'а, register_and_linearize не удаляет файл."""
        from app import config
        from app.services import book_file_writer
        monkeypatch.setattr(config, "LIBRARY_DIR", tmp_path)
        book_dir = tmp_path / "1"
        book_dir.mkdir()
        dst = str(book_dir / "book.fb2")
        with open(dst, "wb") as f:
            f.write(b"content")

        def boom(*args, **kwargs):
            raise RuntimeError("simulated db failure")

        monkeypatch.setattr(book_file_writer.dal, "add_book_file", boom)
        with pytest.raises(RuntimeError):
            register_and_linearize(db, book_id=1, dst=dst, ext="fb2")
        # Файл остался — rollback не внутри helper'а.
        assert os.path.exists(dst)
