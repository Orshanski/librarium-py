export interface ReaderRelocateDetail {
  fraction: number;
  cfi: string;
  isCover?: boolean;
  isOpening?: boolean;
  tocItem?: { label: string; href: string };
  location?: { current: number; total: number };
}

/** Событие `relocate` читалки. `byReader`: страницу сдвинул человек, а не пересчёт раскладки. */
export interface ReaderRelocateEventDetail extends ReaderRelocateDetail {
  byReader: boolean;
}

export type ReaderNavigationRequest =
  | { type: "prev" | "next"; allowDuringInit?: boolean }
  | { type: "goTo"; target: string | number; allowDuringInit?: boolean };

export interface EbookReaderHandle {
  getToc: () => unknown[];
  hasRenderer: () => boolean;
  performNavigation: (request: ReaderNavigationRequest) => Promise<void>;
}

/**
 * `onReady` fires once content is loaded and the initial navigation has completed.
 * `onOpenFailed` fires instead of `onReady` when the file could not be opened.
 * `onRelocate` is UI-only and follows foliate location changes.
 * `onSavePosition` is persistence-only and runs when the reader moved the page, and when a book
 * without a saved position is opened.
 */
export interface ReaderCallbacks {
  onRelocate?: (detail: ReaderRelocateDetail) => void;
  onReady?: () => void;
  onOpenFailed?: (err: unknown) => void;
  onSavePosition?: (cfi: string, fraction: number) => void;
}
