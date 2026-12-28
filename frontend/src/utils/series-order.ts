import type { Book } from "@/types";

const place = (book: Book) => book.seriesNumber ?? Number.NEGATIVE_INFINITY;

/** Порядок книг в серии: без номера — впереди; на сервере так же — `get_series_books.sql` и страница автора в OPDS. */
export function bySeriesNumber(a: Book, b: Book): number {
  if (place(a) === place(b)) return 0;
  return place(a) < place(b) ? -1 : 1;
}
