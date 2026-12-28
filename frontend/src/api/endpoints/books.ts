import { client, type ClientQuery } from "../client";
import type { OkResponse } from "../types";
import type { Book, BookDetailSnapshot } from "@/types";
import type { SavedFiles } from "./upload";

export type { BookFileInfo, BookIdentifier } from "@/types";

export type BookDetailResponse = BookDetailSnapshot;

export interface BookListParams extends ClientQuery {
  sort?: string;
  cursor?: number;
  pageSize?: number;
  authorIds?: number[] | string[];
  seriesIds?: number[] | string[];
  tagIds?: number[] | string[];
  language?: string[];
}

export interface BookListResponse {
  books: Book[];
  hasMore: boolean;
  nextCursor?: number;
  total?: number;
}

export interface BookUpdatePayload {
  title: string;
  description: string;
  language: string;
  publisher: string | null;
  pubDate: string | null;
  isbn: string | null;
  seriesId: number | string | null;
  seriesNumber: string | null;
  authorIds: (number | string)[];
  tagIds: (number | string)[];
  addFormats: string[];
  deleteFormats: string[];
  coverTempId: string | null;
}

export interface AddFormatResponse {
  ok: true;
  added: string[];
  /** Форматы, которые у книги уже были. */
  skipped: string[];
}

export function listBooks(
  params: BookListParams = {},
  signal?: AbortSignal,
): Promise<BookListResponse> {
  return client<BookListResponse>("GET", "/api/books", {
    query: { ...params },
    signal,
  });
}

export function getBook(
  id: number,
  signal?: AbortSignal,
): Promise<BookDetailResponse> {
  return client<BookDetailResponse>("GET", `/api/books/${id}`, { signal });
}

export function updateBook(
  id: number,
  body: BookUpdatePayload,
): Promise<OkResponse> {
  // Тело ответа больше не несёт деталь: применение приходит серверным событием.
  return client<OkResponse>("PUT", `/api/books/${id}`, { body });
}

export function deleteBook(id: number): Promise<OkResponse> {
  return client<OkResponse>("DELETE", `/api/books/${id}`);
}

export function setRating(id: number, rating: number): Promise<OkResponse> {
  return client<OkResponse>("PUT", `/api/books/${id}/rating`, {
    body: { rating },
  });
}

export function setRead(id: number, isRead: boolean): Promise<OkResponse> {
  return client<OkResponse>("PUT", `/api/books/${id}/read`, {
    body: { isRead },
  });
}

export interface DownloadOptions {
  signal?: AbortSignal;
  onProgress?: (percent: number, bytes: number) => void;
}

export function downloadBook(
  id: number,
  format: string,
  opts: DownloadOptions = {},
): Promise<Blob> {
  return client<Blob>("GET", `/api/books/${id}/download`, {
    query: { format },
    blob: true,
    signal: opts.signal,
    onProgress: opts.onProgress,
  });
}

export function addFormats(
  id: number,
  files: SavedFiles,
): Promise<AddFormatResponse> {
  return client<AddFormatResponse>("POST", `/api/books/${id}/add-format`, {
    body: files,
  });
}
