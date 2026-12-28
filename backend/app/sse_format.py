import json
from collections.abc import Mapping
from typing import Any


def format_sse(event: str, data: Mapping[str, Any]) -> str:
    # Данные — JSON одной строкой: сырой текст с переводами строк порвал бы строку `data:`.
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False, separators=(',', ':'))}\n\n"
