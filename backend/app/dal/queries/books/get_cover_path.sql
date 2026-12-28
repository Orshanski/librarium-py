-- name: get_cover_path(id)^
SELECT cover_path FROM books WHERE id = :id
