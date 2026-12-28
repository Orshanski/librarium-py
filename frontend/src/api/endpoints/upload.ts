import { client } from "../client";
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

export interface UploadResponse {
  tempId: string;
  format: string;
  hasCover: boolean;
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
        let detail = `HTTP ${xhr.status}`;
        try {
          const body = JSON.parse(xhr.responseText) as { detail?: string };
          if (body.detail) detail = body.detail;
        } catch {
          // keep default detail
        }
        reject(new Error(detail));
      }
    };

    xhr.onerror = () => reject(new Error("Ошибка сети"));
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

export function uploadedCoverUrl(tempId: string): string {
  return `/api/uploads/cover/${tempId}`;
}

export function createBookFromUpload(
  files: SavedFiles,
  metadata: UploadMetadata,
): Promise<CreateBookResponse> {
  return client<CreateBookResponse>("POST", "/api/books/create", {
    body: { ...files, metadata },
  });
}
