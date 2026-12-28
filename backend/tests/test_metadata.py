"""Tests for metadata search and cover-proxy endpoints (SSRF Layer 1)."""

from unittest.mock import patch, MagicMock

import httpx
import pytest

from app.config import MAX_COVER_SIZE
from tests._helpers import assert_error, assert_ok
from tests._helpers.http import answer, answering


# ── /api/metadata/search ──


class TestMetadataSearch:
    def test_empty_query(self, reader_client):
        assert assert_ok(reader_client.get("/api/metadata/search", params={"q": ""})) == {"results": []}

    def test_whitespace_query(self, reader_client):
        assert assert_ok(reader_client.get("/api/metadata/search", params={"q": "   "})) == {"results": []}

    def test_auth_required(self, anon_client):
        assert_error(anon_client.get("/api/metadata/search", params={"q": "test"}), 401)

    @patch("app.routers.metadata.search_metadata")
    def test_provider_error_returns_empty(self, mock_search, reader_client):
        mock_search.side_effect = Exception("provider crashed")
        data = assert_ok(reader_client.get("/api/metadata/search", params={"q": "test book"}))
        assert data == {"results": []}

    @patch("app.routers.metadata.search_metadata")
    def test_happy_path(self, mock_search, reader_client):
        result = MagicMock()
        result.to_dict.return_value = {"title": "Test Book", "authors": "Author"}
        mock_search.return_value = [result]
        data = assert_ok(reader_client.get("/api/metadata/search", params={"q": "test"}))
        assert len(data["results"]) == 1
        assert data["results"][0]["title"] == "Test Book"


# ── /api/metadata/cover-proxy ──


class TestCoverProxy:
    def test_auth_required(self, anon_client):
        assert_error(anon_client.get("/api/metadata/cover-proxy",
                                     params={"url": "https://cv5.litres.ru/img.jpg"}), 401)

    def test_empty_url(self, reader_client):
        assert_error(reader_client.get("/api/metadata/cover-proxy"), 400)

    def test_ftp_scheme_rejected(self, reader_client):
        assert_error(reader_client.get("/api/metadata/cover-proxy",
                                       params={"url": "ftp://cv5.litres.ru/img.jpg"}), 400)

    def test_file_scheme_rejected(self, reader_client):
        assert_error(reader_client.get("/api/metadata/cover-proxy",
                                       params={"url": "file:///etc/passwd"}), 400)

    def test_non_whitelist_domain_rejected(self, reader_client):
        assert_error(reader_client.get("/api/metadata/cover-proxy",
                                       params={"url": "https://evil.com/img.jpg"}), 403)

    def test_localhost_rejected(self, reader_client):
        assert_error(reader_client.get("/api/metadata/cover-proxy",
                                       params={"url": "http://localhost:8080/secret"}), 403)

    def test_internal_ip_rejected(self, reader_client):
        assert_error(reader_client.get("/api/metadata/cover-proxy",
                                       params={"url": "http://169.254.169.254/metadata"}), 403)

    URL = "https://cv5.litres.ru/img.jpg"

    def _get(self, client, response, **others):
        with answering({self.URL: response, **others}) as asked:
            return client.get("/api/metadata/cover-proxy", params={"url": self.URL}), asked

    @pytest.mark.parametrize("target", ["https://evil.com/a.jpg", "http://169.254.169.254/metadata"])
    def test_redirect_to_non_whitelist_rejected(self, reader_client, target):
        resp, asked = self._get(reader_client, answer(302, location=target))
        assert_error(resp, 403)
        assert asked == [self.URL]

    @pytest.mark.parametrize("target", ["ftp://cv5.litres.ru/a.jpg", "file:///etc/passwd"])
    def test_other_schemes_are_refused_the_same_at_every_step(self, reader_client, target):
        direct = reader_client.get("/api/metadata/cover-proxy", params={"url": target})
        redirected, asked = self._get(reader_client, answer(302, location=target))
        for resp in (direct, redirected):
            assert_error(resp, 400, message_matches="Обложку с этого адреса скачать нельзя")
        assert asked == [self.URL]

    def test_scheme_in_capitals_is_the_same_scheme(self, reader_client):
        url = self.URL.replace("https", "HTTPS")
        with answering({url: answer(content=b"picture", content_type="image/jpeg")}):
            resp = reader_client.get("/api/metadata/cover-proxy", params={"url": url})
        assert (resp.status_code, resp.content) == (200, b"picture")

    def test_allowed_host_with_internal_address_rejected(self, reader_client):
        inside = [(2, 1, 6, "", ("10.0.0.1", 0))]
        with patch("app.ssrf.socket.getaddrinfo", return_value=inside):
            assert_error(reader_client.get("/api/metadata/cover-proxy", params={"url": self.URL}), 403)

    @pytest.mark.parametrize("response, status, reason", [
        (answer(content=b"<html>hack</html>", content_type="text/html"), 400, "Файл не является изображением"),
        (answer(content=b"?"), 400, "Файл не является изображением"),
        (httpx.ConnectError("timeout"), 502, "Сайт с обложкой не отвечает"),
        (answer(302, location=URL), 502, "Сайт с обложкой её не отдаёт"),
        (answer(302, location="https://evil.com/a.jpg"), 403, "Обложку с этого адреса скачать нельзя"),
    ], ids=["html", "no type", "no network", "loop", "other host"])
    def test_refusals(self, reader_client, response, status, reason):
        # Причину видит человек: правка книги показывает её рядом с «Не удалось загрузить обложку».
        assert_error(self._get(reader_client, response)[0], status, message_matches=reason)

    @pytest.mark.parametrize("foreign", [204, 302, 401, 403, 404, 422, 429, 500, 503])
    def test_foreign_status_is_not_ours(self, reader_client, foreign):
        # 401 чужого сайта страница приняла бы за окончание нашего входа.
        assert_error(self._get(reader_client, answer(foreign))[0], 502, message_matches="Сайт с обложкой её не отдаёт")

    def test_picture_over_the_limit_rejected(self, reader_client):
        content = b"x" * (MAX_COVER_SIZE + 1)
        resp, _ = self._get(reader_client, answer(content=content, content_type="image/jpeg"))
        assert_error(resp, 400, message_matches="Файл обложки слишком большой, можно не больше 10.0 МБ")

    @pytest.mark.parametrize("content_type, shown", [
        ("image/jpeg", "image/jpeg"), ("image/png", "image/png"), ("Image/JPEG; charset=binary", "image/jpeg"),
    ])
    def test_picture_comes_as_is(self, reader_client, content_type, shown):
        resp, _ = self._get(reader_client, answer(content=b"picture", content_type=content_type))
        assert (resp.status_code, resp.headers["content-type"], resp.content) == (200, shown, b"picture")

    def test_redirect_inside_whitelist_is_followed(self, reader_client):
        target = "https://cdn.litres.ru/a.jpg"
        resp, _ = self._get(
            reader_client, answer(302, location=target), **{target: answer(content=b"picture", content_type="image/jpeg")},
        )
        assert resp.content == b"picture"
