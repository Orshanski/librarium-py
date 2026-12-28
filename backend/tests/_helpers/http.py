"""Ответы чужого сервера вместо сети."""
from collections.abc import Generator
from contextlib import contextmanager
from unittest.mock import patch

import httpx


def answer(status: int = 200, content: bytes = b"", **headers: str) -> httpx.Response:
    """Ответ без Content-Length, если он не назван; `content_type` — заголовок Content-Type."""
    named = {name.replace("_", "-"): value for name, value in headers.items()}
    return httpx.Response(status, headers=named, content=iter([content]))


@contextmanager
def answering(answers: dict[str, httpx.Response | Exception]) -> Generator[list[str]]:
    """Сеть отвечает по адресу из `answers`, все адреса внешние. Отдаёт список запрошенных адресов."""
    asked: list[str] = []

    @contextmanager
    def stream(_method, url, **_options):
        asked.append(url)
        found = answers[url]
        if isinstance(found, Exception):
            raise found
        yield found

    with patch("app.covers.download.httpx.stream", stream), patch("app.ssrf.socket.getaddrinfo", _resolve):
        yield asked


def _resolve(host: str, _port):
    """Имена ведут на внешний адрес, а записанный цифрами — сам на себя."""
    address = host if host.replace(".", "").isdigit() else "93.184.216.34"
    return [(2, 1, 6, "", (address, 0))]
