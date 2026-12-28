import type { UploadDuplicate, UploadMetadata } from "@/api/endpoints/upload";
import type { BookGroup, ReadyEntry, UploadDuplicateAction, UploadEntry } from "./upload-form.types";

/** Одинаков у файлов одной книги. */
function bookKey({ metadata }: ReadyEntry): string {
  return (metadata.title.trim() + "|||" + metadata.authors.trim()).toLowerCase();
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

function readyFiles(group: BookGroup): ReadyEntry[] {
  return group.files.filter((f) => f.status === "ready");
}

/** null — ни один файл не загружен. */
export function groupMetadata(group: BookGroup): UploadMetadata | null {
  const [first, ...rest] = readyFiles(group).map((f) => f.metadata);
  return first ? rest.reduce(mergeMeta, first) : null;
}

export function similarBook(group: BookGroup): UploadDuplicate | null {
  return readyFiles(group).find((f) => f.duplicate)?.duplicate ?? null;
}

export function duplicateAction(group: BookGroup): UploadDuplicateAction | null {
  const similar = similarBook(group);
  return similar ? group.duplicateActions[similar.id] ?? null : null;
}

export function needsDuplicateAction(group: BookGroup): boolean {
  return similarBook(group) !== null && duplicateAction(group) === null;
}

export function mergeGroups(target: BookGroup, source: BookGroup): BookGroup {
  return {
    ...target,
    files: [...target.files, ...source.files],
    duplicateActions: { ...source.duplicateActions, ...target.duplicateActions },
  };
}

/**
 * Файл загрузился. Он остаётся в карточке, куда его положил человек, а карточка из него одного
 * присоединяется к карточке той же книги.
 */
export function placeArrived(groups: BookGroup[], entry: ReadyEntry): BookGroup[] {
  const home = groups.find((g) => g.files.some((f) => f.id === entry.id));
  if (!home) return groups;
  if (home.files.length > 1) return updateFileInGroups(groups, entry.id, () => entry);

  const arrived = { ...home, files: [entry] };
  const others = groups.filter((g) => g !== home);
  const sameBook = others.find((g) => readyFiles(g).some((f) => bookKey(f) === bookKey(entry)));
  return sameBook
    ? others.map((g) => (g === sameBook ? mergeGroups(sameBook, arrived) : g))
    : [...others, arrived];
}

/** Из файлов одного формата в книгу идёт первый. */
export function splitByFormat(group: BookGroup): { kept: ReadyEntry[]; repeated: ReadyEntry[] } {
  const kept: ReadyEntry[] = [];
  const repeated: ReadyEntry[] = [];
  for (const file of readyFiles(group)) {
    (kept.some((k) => k.format === file.format) ? repeated : kept).push(file);
  }
  return { kept, repeated };
}

export function hasRepeatedFormat(group: BookGroup): boolean {
  return splitByFormat(group).repeated.length > 0;
}

/** Файл, обложка которого становится обложкой книги. */
export function coverFile(group: BookGroup): ReadyEntry | null {
  return readyFiles(group).find((f) => f.coverUrl) ?? null;
}

export function shownCoverUrl(group: BookGroup): string | null {
  const kept = duplicateAction(group) === "add-format" ? similarBook(group)?.coverUrl : null;
  return kept || (coverFile(group)?.coverUrl ?? null);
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
