import { RefObject, useEffect } from "react";
import type { EbookReaderHandle } from "../types/reader-handle";
import { onPageReturn } from "../utils/page-return";

export function useReaderLifecycle(
  readerRef: RefObject<EbookReaderHandle | null>,
  bookReady: boolean,
  resumePosition: string | number | null,
  clearResumePosition: () => void,
) {
  useEffect(() => {
    if (resumePosition == null) return;
    if (!bookReady) return;
    const reader = readerRef.current;
    if (!reader) return;
    let cancelled = false;
    void (async () => {
      try {
        await reader.performNavigation({ type: "restore", target: resumePosition });
        if (!cancelled) clearResumePosition();
      } catch (err) {
        if (location.hostname === "localhost") {
          console.error("[reader] failed to apply resume position:", err);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bookReady, clearResumePosition, readerRef, resumePosition]);

  useEffect(() => {
    return onPageReturn(() => {
      if (!bookReady) return;
      if (!readerRef.current?.hasRenderer()) {
        globalThis.location.reload();
      }
    });
  }, [bookReady, readerRef]);
}
