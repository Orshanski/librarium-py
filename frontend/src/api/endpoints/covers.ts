import { client } from "../client";

export interface CoverUploadResponse {
  ok: true;
  coverTempId: string;
  tempCoverUrl: string;
}

/**
 * Обложка в полном размере; `coverPath` — адрес от сервера, метка времени в нём меняется вместе с книгой.
 * null — у книги нет обложки.
 */
export function fullCoverUrl(coverPath: string | null): string | null {
  if (!coverPath) return null;
  const [path, query] = coverPath.split("?");
  const params = new URLSearchParams(query);
  params.set("full", "1");
  return `${path}?${params}`;
}

export async function getCover(coverPath: string | null): Promise<Blob | null> {
  const url = fullCoverUrl(coverPath);
  return url === null ? null : client<Blob>("GET", url, { blob: true });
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
