import type { BookFileInfo, BookFormat, BookIdentifier } from "@/types";
import { formatSize } from "./format-size";

/** Файлы книги, какими их видит человек. */
export function shownFormats(files: BookFileInfo[]): BookFormat[] {
  return files.map((f) => ({ format: f.format, size: formatSize(f.fileSize ?? 0) }));
}

export function isbnOf(identifiers: BookIdentifier[]): string | null {
  return identifiers.find((i) => i.type === "isbn")?.value || null;
}
