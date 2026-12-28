import { client } from "../client";
import { OfflineError, responseError } from "../errors";
import type { AuthorRef } from "@/types";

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

export interface UploadedFile {
  tempId: string;
  format: string;
}

export interface UploadResponse extends UploadedFile {
  /** null — в файле нет обложки. */
  coverUrl: string | null;
  metadata: UploadMetadata;
  duplicate: UploadDuplicate | null;
}

/** Загруженные файлы одной книги; после записи сервер удаляет все названные. */
export interface SavedFiles {
  tempIds: string[];
  /** Файл, чья обложка показана на карточке; может не входить в `tempIds`. */
  coverTempId: string | null;
}

export interface UploadOptions {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

export interface CreateBookResponse {
  bookId: number;
}

export type SendFile<T> = (file: File, opts?: UploadOptions) => Promise<T>;

/** Файл новой книги: в ответе и сведения о ней. */
export const uploadNewBook: SendFile<UploadResponse> = (file, opts) => sendFile("/api/upload", file, opts);

/** Файл для книги, которая уже есть: сведений сервер не ищет. */
export const uploadBookFile: SendFile<UploadedFile> = (file, opts) => sendFile("/api/uploads", file, opts);

function sendFile<T>(url: string, file: File, opts: UploadOptions = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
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
          resolve(JSON.parse(xhr.responseText) as T);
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

/** Неудача не мешает человеку: неудалённое сервер уберёт сам, `cleanup_old_uploads` в temp_files.py. */
export async function deleteTempUpload(tempId: string): Promise<void> {
  try {
    await client("DELETE", `/api/uploads/${tempId}`);
  } catch (err) {
    console.warn("Upload cleanup failed:", err);
  }
}

export function createBookFromUpload(
  files: SavedFiles,
  metadata: UploadMetadata,
): Promise<CreateBookResponse> {
  return client<CreateBookResponse>("POST", "/api/books/create", {
    body: { ...files, metadata },
  });
}
