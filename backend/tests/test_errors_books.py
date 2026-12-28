"""Gap-coverage for books router error paths (401/403/404)."""
import pytest

from tests._helpers import assert_error
from tests._helpers.images import make_jpeg


# --- 401 paths ---

def test_get_book_unauthenticated_is_401(anon_client):
    assert_error(anon_client.get("/api/books/1"), 401)


def test_list_books_unauthenticated_is_401(anon_client):
    assert_error(anon_client.get("/api/books"), 401)


# --- 403 paths (admin-only PUT/DELETE) ---

def test_reader_cannot_update_book(reader_client):
    assert_error(reader_client.put("/api/books/1", json={"title": "X"}), 403)


def test_reader_cannot_delete_book(reader_client):
    assert_error(reader_client.delete("/api/books/1"), 403)


# --- 404 paths ---

MISSING = 999999
RECAP = {
    "version": 1, "bookId": MISSING, "book": {"title": "Т", "authors": []},
    "recap": {"sections": [{"title": "Р", "kind": "prose", "paragraphs": ["А"]}]},
    "retell": {"parts": [{"number": 1, "paragraphs": ["А"]}]},
}
TRANSLATE = {"bookId": MISSING, "selectedText": "a", "paragraph": "a", "messages": [], "targetLanguage": "ru"}


@pytest.mark.parametrize(("method", "address", "request_args"), [
    ("GET", f"/api/books/{MISSING}", {}),
    ("PUT", f"/api/books/{MISSING}", {"json": {"title": "X"}}),
    ("DELETE", f"/api/books/{MISSING}", {}),
    ("POST", f"/api/books/{MISSING}/cover", {"files": {"file": ("a.jpg", make_jpeg(), "image/jpeg")}}),
    ("DELETE", f"/api/books/{MISSING}/cover", {}),
    ("POST", f"/api/books/{MISSING}/add-format", {"json": {"tempIds": ["gone1234"]}}),
    ("GET", f"/api/books/{MISSING}/download?format=epub", {}),
    ("GET", f"/api/books/{MISSING}/similar", {}),
    ("PUT", f"/api/books/{MISSING}/recap", {"json": RECAP}),
    ("PUT", f"/api/reader/progress/{MISSING}", {"json": {"position": "ch1", "lastDevice": "x", "fraction": 0.1}}),
    ("POST", "/api/translate/chat", {"json": TRANSLATE}),
    ("PUT", f"/api/books/{MISSING}/rating", {"json": {"rating": 5}}),
    ("PUT", f"/api/books/{MISSING}/read", {"json": {"isRead": True}}),
    ("PUT", f"/api/books/{MISSING}/hidden", {"json": {"isHidden": True}}),
])
def test_missing_book_is_named_the_same_everywhere(admin_client, monkeypatch, method, address, request_args):
    monkeypatch.setattr("app.services.translate_service.ANTHROPIC_API_KEY", "test-key")
    assert_error(admin_client.request(method, address, **request_args), 404, message_matches="Книга не найдена")

