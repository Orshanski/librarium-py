import type { UploadDuplicate, UploadMetadata } from "@/api/endpoints/upload";
import type { ErrorReason } from "@/api/error-reason";

export type UploadDuplicateAction = "add-format" | "new-book";

export interface UploadEntry {
  id: string;
  tempId: string;
  name: string;
  size: string;
  format: string;
  progress: number;
  status: "uploading" | "ready" | "error";
  error?: string;
  coverUrl?: string | null;
}

export type SaveOutcome =
  | { status: "saving" }
  /** skipped — форматы, которые у книги уже есть. */
  | { status: "saved"; skipped: string[] }
  | { status: "failed"; reason: ErrorReason };

export interface BookGroup {
  key: string;
  metadata: UploadMetadata;
  files: UploadEntry[];
  duplicate: UploadDuplicate | null;
  duplicateAction: UploadDuplicateAction | null;
  /** null — книгу не сохраняли. */
  outcome: SaveOutcome | null;
}
