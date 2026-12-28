"""Номер книги в серии: строка из файла или от человека — в число и обратно."""
import math
import re

_NUMBER = re.compile(r"\s*([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))")


def parse_series_number(text: str | None) -> float | None:
    """Число в начале строки, дробь через точку или запятую; None — номера нет."""
    found = _NUMBER.match(text or "")
    number = float(found[1].replace(",", ".")) if found else math.inf
    return number if math.isfinite(number) else None


def format_series_number(number: float | None) -> str:
    return "" if number is None else str(number).removesuffix(".0")
