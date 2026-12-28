import { client } from "../client";
import type { OkResponse } from "../types";

export interface CoverUploadResponse {
  ok: true;
  tempCoverUrl: string;
}

/** Обложка в полном размере; `coverPath` — адрес от сервера, метка времени в нём меняется вместе с книгой. */
export function fullCoverUrl(coverPath: string): string {
  if (!coverPath) return coverPath;
  const [path, query] = coverPath.split("?");
  const params = new URLSearchParams(query);
  params.set("full", "1");
  return `${path}?${params}`;
}

export function getCover(coverPath: string): Promise<Blob> {
  return client<Blob>("GET", fullCoverUrl(coverPath), { blob: true });
}

export function uploadCover(
  bookId: number,
  file: Blob | File,
  filename?: string,
): Promise<CoverUploadResponse> {
  const form = new FormData();
  form.append("file", file, filename);
  return client<CoverUploadResponse>("POST", `/api/books/${bookId}/cover`, { body: form });
}

export function discardCover(bookId: number): Promise<OkResponse> {
  return client<OkResponse>("DELETE", `/api/books/${bookId}/cover`);
}
