import type { UploadMetadata, UploadResponse } from "@/api/endpoints/upload";
import type { BookGroup, LoadedGroup, ReadyEntry, UploadEntry } from "./upload-form.types";

export function bookKey({ title, authors }: UploadMetadata): string {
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

export function mergeGroups(target: BookGroup, source: BookGroup): BookGroup {
  const files = [...target.files, ...source.files];
  if (!target.metadata) return { ...source, key: target.key, files };
  return {
    ...target,
    files,
    metadata: source.metadata ? mergeMeta(target.metadata, source.metadata) : target.metadata,
  };
}

/**
 * Файл загрузился. Он остаётся в карточке, куда его положил человек, а карточка из него одного
 * присоединяется к карточке той же книги.
 */
export function placeArrived(
  groups: BookGroup[], entry: ReadyEntry, { metadata, duplicate }: Pick<UploadResponse, "metadata" | "duplicate">,
): BookGroup[] {
  const home = groups.find((g) => g.files.some((f) => f.id === entry.id));
  if (!home) return groups;
  const arrived: BookGroup = {
    key: home.key, metadata, files: [entry], duplicate, duplicateAction: null, outcome: null,
  };

  if (home.files.length > 1) {
    const files = home.files.map((f) => (f.id === entry.id ? entry : f));
    return groups.map((g) => (g === home ? { ...mergeGroups(home, arrived), files } : g));
  }
  const others = groups.filter((g) => g !== home);
  const sameBook = others.find((g) => g.files.some((f) => f.status === "ready" && f.bookKey === entry.bookKey));
  return sameBook
    ? others.map((g) => (g === sameBook ? mergeGroups(sameBook, arrived) : g))
    : [...others, arrived];
}

export function isLoaded(group: BookGroup): group is LoadedGroup {
  return group.metadata !== null && group.files.some((f) => f.status === "ready");
}

/** Из файлов одного формата в книгу идёт первый. */
export function splitByFormat(files: UploadEntry[]): { kept: ReadyEntry[]; repeated: ReadyEntry[] } {
  const kept: ReadyEntry[] = [];
  const repeated: ReadyEntry[] = [];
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
export function coverFile(group: BookGroup): ReadyEntry | null {
  return group.files.find((f): f is ReadyEntry => f.status === "ready" && Boolean(f.coverUrl)) ?? null;
}

export function shownCoverUrl(group: BookGroup): string | null {
  if (group.duplicateAction === "add-format" && group.duplicate?.coverUrl) return group.duplicate.coverUrl;
  return coverFile(group)?.coverUrl ?? null;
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
