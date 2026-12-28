import { uploadedCoverUrl, type UploadMetadata } from "@/api/endpoints/upload";
import type { BookGroup, UploadEntry } from "./upload-form.types";

export function formatSize(bytes: number): string {
  if (bytes > 1048576) return (bytes / 1048576).toFixed(1) + " MB";
  return Math.round(bytes / 1024) + " KB";
}

export function groupKey(title: string, authors: string): string {
  return (title.trim() + "|||" + authors.trim()).toLowerCase();
}

export function mergeMeta(a: UploadMetadata, b: UploadMetadata): UploadMetadata {
  const pick = (va: string, vb: string) => va || vb;
  return {
    title: a.title.length >= b.title.length ? a.title : b.title,
    authors: pick(a.authors, b.authors),
    series: pick(a.series, b.series),
    seriesNumber: pick(a.seriesNumber, b.seriesNumber),
    description: (a.description || "").length >= (b.description || "").length ? a.description : b.description,
    language: pick(a.language, b.language),
    tags: (a.tags || "").length >= (b.tags || "").length ? a.tags : b.tags,
    publisher: pick(a.publisher, b.publisher),
    pubDate: pick(a.pubDate, b.pubDate),
    isbn: pick(a.isbn, b.isbn),
  };
}

/** Из файлов одного формата в книгу идёт первый. */
export function splitByFormat(files: UploadEntry[]): { kept: UploadEntry[]; repeated: UploadEntry[] } {
  const kept: UploadEntry[] = [];
  const repeated: UploadEntry[] = [];
  for (const file of files) {
    if (file.status !== "ready") continue;
    (kept.some((k) => k.format === file.format) ? repeated : kept).push(file);
  }
  return { kept, repeated };
}

export function hasRepeatedFormat(group: BookGroup): boolean {
  return splitByFormat(group.files).repeated.length > 0;
}

/** Файл, обложка которого становится обложкой книги. */
export function coverFile(group: BookGroup): UploadEntry | null {
  return group.files.find((f) => f.hasCover) ?? null;
}

export function shownCoverUrl(group: BookGroup): string | null {
  if (group.duplicateAction === "add-format" && group.duplicate?.coverUrl) return group.duplicate.coverUrl;
  const file = coverFile(group);
  return file && uploadedCoverUrl(file.tempId);
}

export function updateFileInGroups(
  groups: BookGroup[],
  fileId: string,
  transform: (file: UploadEntry) => UploadEntry,
): BookGroup[] {
  return groups.map((g) => ({
    ...g,
    files: g.files.map((f) => (f.id === fileId ? transform(f) : f)),
  }));
}