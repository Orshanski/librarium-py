"""Обложка PDF по адресу из сети: что не скачалось или не картинка — книга без обложки."""
import httpx
import pytest

from app.config import MAX_COVER_SIZE
from app.covers.picture import CoverPicture
from app.enrichers.cover_fetcher import fetch_cover
from app.ssrf import is_safe_url
from tests._helpers.http import answer, answering
from tests._helpers.images import make_jpeg, make_png

URL = "https://example.com/books/1"
JPEG = make_jpeg()


def _fetch(response: httpx.Response | Exception) -> CoverPicture | None:
    with answering({URL: response}):
        return fetch_cover(URL)


@pytest.mark.parametrize("content, content_type, ext", [
    (JPEG, "image/jpeg", "jpg"),
    (make_png(), "image/png", "png"),
    (JPEG, "image/jpeg; charset=utf-8", "jpg"),
])
def test_picture_is_downloaded(content, content_type, ext):
    assert _fetch(answer(content=content, content_type=content_type)) == CoverPicture(content, ext)


def test_malformed_content_length_is_ignored():
    assert _fetch(answer(content=JPEG, content_type="image/jpeg", content_length="abc")) == CoverPicture(JPEG, "jpg")


@pytest.mark.parametrize("response", [
    answer(content=b"<html>", content_type="text/html"),
    answer(content=JPEG),
    answer(content=JPEG, content_type="image/jpeg", content_length=str(MAX_COVER_SIZE + 1)),
    answer(content=JPEG + b"x" * MAX_COVER_SIZE, content_type="image/jpeg"),
    answer(404, content=JPEG, content_type="image/jpeg"),
    answer(302),
    answer(302, location=URL),
    httpx.ConnectError("connection refused"),
], ids=["not a picture", "no type", "declared too large", "too large", "404", "nowhere", "loop", "no network"])
def test_no_cover(response):
    assert _fetch(response) is None


@pytest.mark.parametrize("url", ["", "javascript:alert(1)", "ftp://example.com/f.jpg", "file:///etc/passwd"])
def test_other_addresses_are_refused(url):
    with answering({}) as asked:
        assert fetch_cover(url) is None
    assert asked == []


def test_redirect_is_followed_to_any_public_address():
    with answering({
        URL: answer(302, location="/cover"),
        "https://example.com/cover": answer(302, location="https://cdn.example.org/a.jpg"),
        "https://cdn.example.org/a.jpg": answer(content=JPEG, content_type="image/jpeg"),
    }) as asked:
        assert fetch_cover(URL) == CoverPicture(JPEG, "jpg")
    assert len(asked) == 3


@pytest.mark.parametrize("hops", [0, 1, 2])
def test_internal_address_is_refused_at_every_step(hops):
    internal = "http://169.254.169.254/metadata"
    chain = [f"https://example.com/{n}" for n in range(hops)] + [internal]
    answers: dict = {url: answer(302, location=following) for url, following in zip(chain, chain[1:])}
    answers[internal] = answer(content=JPEG, content_type="image/jpeg")
    with answering(answers) as asked:
        assert fetch_cover(chain[0]) is None
    assert internal not in asked


@pytest.mark.parametrize("host", [
    "localhost", "127.0.0.1", "169.254.169.254", "10.0.0.1", "192.168.1.1", "172.16.0.1",
])
def test_internal_addresses(host):
    assert is_safe_url(f"http://{host}/cover.jpg") is False
