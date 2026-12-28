import type { UploadResponse } from "@/api/endpoints/upload";
import type { ErrorReason } from "@/api/error-reason";

export type UploadDuplicateAction = "add-format" | "new-book";

interface EntryFile {
  id: string;
  name: string;
  size: string;
  format: string;
}

export type ReadyEntry = EntryFile & UploadResponse & { status: "ready" };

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
  files: UploadEntry[];
  /** Что человек выбрал для похожей книги, по её номеру: у другой книги выбор свой. */
  duplicateActions: Partial<Record<number, UploadDuplicateAction>>;
  /** null — книгу не сохраняли. */
  outcome: SaveOutcome | null;
}
