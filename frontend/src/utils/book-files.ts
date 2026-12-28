import type { BookFileInfo, BookFormat } from "@/types";
import { formatSize } from "./format-size";

/** Файлы книги, какими их видит человек. */
export function shownFormats(files: BookFileInfo[]): BookFormat[] {
  return files.map((f) => ({ format: f.format, size: formatSize(f.fileSize ?? 0) }));
}