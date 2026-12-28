import pytest

from app.exceptions import BadInputError
from app.fs_utils import assert_within


def test_path_inside_is_returned(tmp_path):
    assert assert_within(tmp_path, tmp_path / "a" / ".." / "b.epub") == str(tmp_path.resolve() / "b.epub")


def test_path_outside_is_refused(tmp_path):
    with pytest.raises(BadInputError, match="Path escapes allowed root"):
        assert_within(tmp_path, tmp_path / ".." / "evil.epub")
