"""Unit-тесты для book_file_writer helpers."""
from app.dal.books import get_book_file
from app.services import book_file_writer
from app.services.book_file_writer import place_books, taken_formats
from app.services.book_folder import change_folder
from app.services.temp_cleanup import TempBook


class TestTakenFormats:
    """Baseline: у книги 1 есть FB2 и нет EPUB (см. seed.py)."""
    BOOKS = [TempBook("a.fb2", "fb2"), TempBook("a.epub", "epub")]

    def test_only_formats_of_the_book(self, db):
        # Ловит ответ «заняты все присланные», когда у книги занят только один.
        assert taken_formats(db, 1, self.BOOKS) == ["FB2"]

    def test_format_being_deleted_is_free(self, db):
        assert taken_formats(db, 1, self.BOOKS, freed=["FB2"]) == []


class TestPlaceBooks:
    def _place(self, db, tmp_path, ext: str) -> int:
        source = tmp_path / f"source.{ext}"
        source.write_bytes(b"original content")
        with change_folder(db, 1) as folder:
            place_books(db, folder, [TempBook(str(source), ext)])
        row = get_book_file(db, 1, ext.upper())
        assert row is not None
        return db.execute("SELECT file_size FROM book_files WHERE id = ?", (row["id"],)).fetchone()[0]

    def test_only_pdf_is_linearized(self, db, tmp_path, monkeypatch):
        called = []
        monkeypatch.setattr(book_file_writer, "linearize_pdf_in_place", called.append)
        assert self._place(db, tmp_path, "epub") == len(b"original content")
        assert called == []

    def test_pdf_size_is_measured_after_linearizing(self, db, tmp_path, monkeypatch):
        def fake_linearize(path):
            with open(path, "wb") as f:
                f.write(b"linearized (different length)")

        monkeypatch.setattr(book_file_writer, "linearize_pdf_in_place", fake_linearize)
        assert self._place(db, tmp_path, "pdf") == len(b"linearized (different length)")
