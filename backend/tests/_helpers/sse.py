"""Поток событий в тестах: разбор сообщений и поддельный запрос."""
import json


def parse_sse(text: str) -> list[tuple[str, dict]]:
    events = []
    for block in text.strip().split("\n\n"):
        lines = block.split("\n")
        name = next(line[len("event: "):] for line in lines if line.startswith("event: "))
        data_lines = [line[len("data: "):] for line in lines if line.startswith("data: ")]
        assert len(data_lines) == 1, f"данные события — одной строкой: {block!r}"
        events.append((name, json.loads(data_lines[0])))
    return events


class FakeRequest:
    """Обрывается после `disconnect_after` проверок связи или когда тест выставит `disconnected`."""

    def __init__(self, since: str | None = None, *, disconnect_after: int | None = None):
        self.query_params = {} if since is None else {"since": since}
        self.disconnected = False
        self._checks_left = disconnect_after

    async def is_disconnected(self) -> bool:
        if self._checks_left is not None:
            if self._checks_left == 0:
                return True
            self._checks_left -= 1
        return self.disconnected
