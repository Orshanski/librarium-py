-- name: update_book_file_path(id, file_path)!
UPDATE book_files SET file_path = :file_path WHERE id = :id
