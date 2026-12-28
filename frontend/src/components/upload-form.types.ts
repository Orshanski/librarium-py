import type { UploadDuplicate, UploadMetadata } from "@/api/endpoints/upload";
import type { ErrorReason } from "@/api/error-reason";

export type UploadDuplicateAction = "add-format" | "new-book";

interface EntryFile {
  id: string;
  name: string;
  size: string;
  format: string;
}

export type ReadyEntry = EntryFile & {
  status: "ready";
  tempId: string;
  coverUrl: string | null;
  /** Одинаков у файлов одной книги. */
  bookKey: string;
};

export type UploadEntry =
  | EntryFile & { status: "uploading"; progress: number }
  | ReadyEntry
  | EntryFile & { status: "error"; error: string };

export type SaveOutcome =
  | { status: "saving" }
  /** skipped — форматы, которые у книги уже есть. */
  | { status: "saved"; skipped: string[] }
  | { status: "failed"; reason: ErrorReason };

export interface BookGroup {
  key: string;
  /** null — ни один файл ещё не загрузился. */
  metadata: UploadMetadata | null;
  files: UploadEntry[];
  duplicate: UploadDuplicate | null;
  duplicateAction: UploadDuplicateAction | null;
  /** null — книгу не сохраняли. */
  outcome: SaveOutcome | null;
}

/** Книга, которую можно сохранить. */
export type LoadedGroup = BookGroup & { metadata: UploadMetadata };
