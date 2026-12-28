from pathlib import Path
from app.enrichers.pdf_render import render_cover

FIXTURES = Path(__file__).parent / "fixtures"


def test_render_cover_returns_jpeg_bytes():
    cover = render_cover(str(FIXTURES / "tiny.pdf"))
    assert cover is not None and cover.ext == "jpg"
    # JPEG magic bytes
    assert cover.data[:3] == b"\xff\xd8\xff"


def test_render_cover_missing_file_returns_none():
    assert render_cover("/nonexistent/path.pdf") is None
