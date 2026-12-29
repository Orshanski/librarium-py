"""Ответ потоком событий: заголовки, с которыми его не задерживают прокси и браузер."""
from collections.abc import AsyncIterator

from fastapi.responses import StreamingResponse


def sse_response(messages: AsyncIterator[str]) -> StreamingResponse:
    return StreamingResponse(
        messages,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
