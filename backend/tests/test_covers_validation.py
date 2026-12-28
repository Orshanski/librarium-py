"""Cover upload validation: format, size, MIME checks."""

import os
import time
from pathlib import Path
from unittest.mock import patch

import pytest

from tests._helpers import assert_error, assert_ok
from tests._helpers.covers import choose_cover
from tests._helpers.images import make_jpeg

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "books"

TINY_PNG = (Path(__file__).resolve().parent / "fixtures" / "test_cover.png").read_bytes()


# ── Covers: GET ──

class TestCoverGet:
    def test_thumb(self, reader_client):
        resp = reader_client.get("/api/covers/2")
        assert resp.status_code == 200
        assert resp.headers.get("content-type", "") == "image/jpeg"

    def test_full(self, reader_client):
        resp = reader_client.get("/api/covers/2", params={"full": 1})
        assert resp.status_code == 200
        assert resp.headers.get("content-type", "").startswith("image/")

    @pytest.mark.parametrize("params", [{}, {"full": 1}])
    def test_kept_for_an_hour(self, reader_client, params):
        # Срок без конца — только у обложек OPDS: часть адресов сайта идёт без версии (?t=),
        # и замена обложки по ним не была бы видна. Тест ловит смену срока в общей выдаче обложки.
        resp = reader_client.get("/api/covers/2", params=params)
        assert resp.headers["cache-control"] == "public, max-age=3600"

    def test_no_cover(self, reader_client):
        assert_error(reader_client.get("/api/covers/1"), 404)

    def test_nonexistent_book(self, reader_client):
        assert_error(reader_client.get("/api/covers/999"), 404)


# ── Covers: commit flow ──

class TestCoverCommit:
    def test_upload_and_commit(self, admin_client):
        resp = admin_client.post(
            "/api/books/2/cover",
            files={"file": ("new.png", TINY_PNG, "image/png")},
        )
        data = assert_ok(resp)
        assert "tempCoverUrl" in data

        resp = admin_client.put("/api/books/2", json={"coverTempId": data["coverTempId"]})
        assert_ok(resp)

        # verify cover exists on disk (full=1 skips PIL thumb)
        resp = admin_client.get("/api/covers/2", params={"full": 1})
        assert resp.status_code == 200


# ── Covers: discard flow ──

class TestCoverDiscard:
    def test_upload_and_discard(self, admin_client):
        upload = admin_client.post(
            "/api/books/2/cover",
            files={"file": ("new.png", TINY_PNG, "image/png")},
        )
        upload_data = assert_ok(upload)
        temp_url = upload_data["tempCoverUrl"]

        # temp preview is available
        resp = admin_client.get(temp_url)
        assert resp.status_code == 200

        # discard
        resp = admin_client.delete(f"/api/uploads/{upload_data['coverTempId']}")
        assert_ok(resp)

        # temp preview gone
        assert_error(admin_client.get(temp_url), 400, message_matches="Новая обложка больше не хранится")

        # original library cover still there
        resp = admin_client.get("/api/covers/2", params={"full": 1})
        assert resp.status_code == 200


# ── Covers: validation ──

class TestCoverUploadValidation:
    def test_invalid_image_rejected(self, admin_client):
        resp = admin_client.post(
            "/api/books/2/cover",
            files={"file": ("fake.png", b"not an image at all", "image/png")},
        )
        assert_error(resp, 400, message_matches="изображением")

    def test_text_file_as_image_rejected(self, admin_client):
        resp = admin_client.post(
            "/api/books/2/cover",
            files={"file": ("cover.jpg", b"<html>hack</html>", "image/jpeg")},
        )
        assert_error(resp, 400)


# ── Covers: auth ──

class TestCoverAuth:
    def test_reader_cannot_upload_cover(self, reader_client):
        resp = reader_client.post(
            "/api/books/2/cover",
            files={"file": ("new.png", TINY_PNG, "image/png")},
        )
        assert_error(resp, 403)

    def test_reader_cannot_commit_cover(self, reader_client):
        resp = reader_client.put("/api/books/2", json={"coverTempId": "abc123"})
        assert_error(resp, 403)

    def test_reader_cannot_discard_cover(self, reader_client):
        resp = reader_client.delete("/api/uploads/abc123")
        assert_error(resp, 403)

    def test_temp_preview_requires_auth(self, anon_client):
        assert_error(anon_client.get("/api/uploads/cover/2"), 401)


# ── Covers: edge cases ──

class TestCoverEdgeCases:
    def test_upload_nonexistent_book(self, admin_client):
        resp = admin_client.post(
            "/api/books/999/cover",
            files={"file": ("cover.jpg", make_jpeg(), "image/jpeg")},
        )
        assert_error(resp, 404)

    def test_commit_nonexistent_book(self, admin_client):
        assert_error(admin_client.put("/api/books/999", json={"coverTempId": "abc123"}), 404)

    def test_commit_without_upload_returns_400(self, admin_client):
        """PUT /cover без предшествующего POST — теперь honest 400 (было silent 200)."""
        resp = admin_client.put("/api/books/1", json={"coverTempId": "abc123"})
        assert_error(resp, 400)

    def test_temp_preview_non_alphanumeric_id(self, reader_client):
        """После T11: Path(pattern=r'^[a-zA-Z0-9]{1,20}$') → 422 ValidationError."""
        resp = reader_client.get("/api/uploads/cover/abc-def_!@#")
        assert resp.status_code == 422

    def test_oversized_cover_rejected(self, admin_client):
        with patch("app.routers.covers.MAX_COVER_SIZE", 2048):
            resp = admin_client.post(
                "/api/books/2/cover",
                files={"file": ("big.jpg", b"x" * 5120, "image/jpeg")},
            )
        assert_error(resp, 400, message_matches="Файл обложки слишком большой: 5 КБ, можно не больше 2 КБ")

    def test_every_chosen_cover_has_its_own_address(self, admin_client):
        """Две картинки, выбранные в одной правке, не путаются: каждая видна по своему адресу, сохраняется названная."""
        pictures = [make_jpeg(color="red"), make_jpeg(color="blue")]
        chosen = [
            assert_ok(admin_client.post("/api/books/2/cover", files={"file": ("cover.jpg", picture, "image/jpeg")}))
            for picture in pictures
        ]
        assert [admin_client.get(one["tempCoverUrl"]).content for one in chosen] == pictures

        assert_ok(admin_client.put("/api/books/2", json={"coverTempId": chosen[0]["coverTempId"]}))
        assert admin_client.get("/api/covers/2?full=1").content == pictures[0]

    def test_abandoned_cover_leaves_with_the_next_upload(self, admin_client):
        """Правку закрыли, не отменив: обложка старше часа удаляется при следующей загрузке."""
        uploads = Path(os.environ["DATA_DIR"]) / "uploads"
        abandoned = choose_cover(admin_client, 2, make_jpeg())
        two_hours_ago = time.time() - 7200
        os.utime(uploads / f"{abandoned}-cover.jpg", (two_hours_ago, two_hours_ago))
        fresh = choose_cover(admin_client, 1, make_jpeg())
        assert [p.name for p in uploads.iterdir()] == [f"{fresh}-cover.jpg"]
