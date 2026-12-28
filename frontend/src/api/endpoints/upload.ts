import { client } from "../client";
import { OfflineError, responseError, TooLargeError } from "../errors";
import { formatSize } from "@/utils/format-size";
import type { AuthorRef } from "@/types";

/** Байты. Столько же пропускают Cloudflare, nginx и сервер (`MAX_BOOK_SIZE`). */
const MAX_UPLOAD_SIZE = 100 * 1048576;

export interface UploadMetadata {
  title: string;
  authors: string;
  series: string;
  seriesNumber: string;
  description: string;
  language: string;
  tags: string;
  publisher: string;
  pubDate: string;
  isbn: string;
}

export interface UploadDuplicate {
  id: number;
  title: string;
  authors: AuthorRef[];
  /** null — у книги нет обложки. */
  coverUrl: string | null;
}

export interface UploadResponse {
  tempId: string;
  format: string;
  /** null — в файле нет обложки. */
  coverUrl: string | null;
  metadata: UploadMetadata;
  duplicate: UploadDuplicate | null;
}

/** Загруженные файлы одной книги и тот из них, чья обложка показана на карточке. */
export interface SavedFiles {
  tempIds: string[];
  coverTempId: string | null;
}

export interface UploadOptions {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export interface DeleteTempResponse {
  ok: true;
}

export interface CreateBookResponse {
  bookId: number;
}

export function uploadTempFile(
  file: File,
  opts: UploadOptions = {},
): Promise<UploadResponse> {
  if (file.size > MAX_UPLOAD_SIZE) {
    return Promise.reject(new TooLargeError(
      413, `Файл слишком большой: ${formatSize(file.size)}, можно не больше ${formatSize(MAX_UPLOAD_SIZE)}`,
    ));
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");
    xhr.withCredentials = true;
    xhr.setRequestHeader("X-Requested-With", "XMLHttpRequest");

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && opts.onProgress) {
        const pct = Math.min(Math.round((e.loaded / e.total) * 100), 99);
        opts.onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status === 200) {
        try {
          resolve(JSON.parse(xhr.responseText) as UploadResponse);
        } catch {
          reject(new Error("Invalid response"));
        }
      } else {
        let body: unknown = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          // Прокси отвечает страницей HTML.
        }
        reject(responseError(xhr.status, body));
      }
    };

    xhr.onerror = () => reject(new OfflineError());
    xhr.onabort = () => {
      const err = new Error("Aborted");
      err.name = "AbortError";
      reject(err);
    };

    if (opts.signal) {
      if (opts.signal.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
        return;
      }
      opts.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }

    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

export function deleteTempUpload(tempId: string): Promise<DeleteTempResponse> {
  return client<DeleteTempResponse>("DELETE", `/api/uploads/${tempId}`);
}

export function createBookFromUpload(
  files: SavedFiles,
  metadata: UploadMetadata,
): Promise<CreateBookResponse> {
  return client<CreateBookResponse>("POST", "/api/books/create", {
    body: { ...files, metadata },
  });
}
