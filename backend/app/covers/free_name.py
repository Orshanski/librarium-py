from collections.abc import Callable
from itertools import chain, count


def free_name(name: str, is_taken: Callable[[str], bool]) -> str:
    """`name`, а если занято — `name-2`, `name-3` и дальше."""
    return next(n for n in chain([name], (f"{name}-{i}" for i in count(2))) if not is_taken(n))
