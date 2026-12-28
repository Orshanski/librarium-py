"""Similar books endpoint error paths."""
from tests._helpers import assert_error


def test_similar_unauthenticated_is_401(anon_client):
    assert_error(anon_client.get("/api/books/1/similar"), 401)
