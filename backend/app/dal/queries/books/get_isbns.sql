-- name: get_isbns()
SELECT book_id, value FROM book_identifiers
WHERE id IN (
    SELECT MIN(id) FROM book_identifiers WHERE type = 'isbn' AND book_id IN ({placeholders}) GROUP BY book_id
)
