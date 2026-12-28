export interface ReaderRelocateDetail {
  fraction: number;
  cfi: string;
  isCover?: boolean;
  isOpening?: boolean;
  tocItem?: { label: string; href: string };
  location?: { current: number; total: number };
}

/**
 * Событие `relocate` читалки. `moved`: листание, прокрутка или переход, а не пересчёт раскладки.
 * Кто попросил о переходе, движок не знает.
 */
export interface ReaderRelocateEventDetail extends ReaderRelocateDetail {
  moved: boolean;
}

/** `restore` — вернуться на уже записанное место: при открытии книги или с другого устройства. */
export type ReaderNavigationRequest =
  | { type: "prev" | "next"; allowDuringInit?: boolean }
  | { type: "goTo" | "restore"; target: string | number; allowDuringInit?: boolean };

export interface EbookReaderHandle {
  getToc: () => unknown[];
  hasRenderer: () => boolean;
  performNavigation: (request: ReaderNavigationRequest) => Promise<void>;
}

/**
 * `onReady` fires once content is loaded and the initial navigation has completed.
 * `onOpenFailed` fires instead of `onReady` when the file could not be opened.
 * `onRelocate` is UI-only and follows foliate location changes.
 * `onSavePosition` is persistence-only and runs on every move of the page except `restore`;
 * opening a book without a saved position counts as a move.
 */
export interface ReaderCallbacks {
  onRelocate?: (detail: ReaderRelocateDetail) => void;
  onReady?: () => void;
  onOpenFailed?: (err: unknown) => void;
  onSavePosition?: (cfi: string, fraction: number) => void;
}
