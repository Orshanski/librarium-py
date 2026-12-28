import { useCallback, useState } from "react";
import { failureText } from "@/api/error-reason";

/** Скачанный файл не открылся: текст для человека, пока на странице этот же файл, и обработчик для читалки. */
export function useOpenFailure(bookBlob: Blob | null): { openError: string | null; handleOpenFailed: (err: unknown) => void } {
  const [failure, setFailure] = useState<{ blob: Blob | null; text: string } | null>(null);
  const handleOpenFailed = useCallback((err: unknown) => {
    setFailure({ blob: bookBlob, text: failureText("Не удалось открыть книгу", err) });
  }, [bookBlob]);
  return { openError: failure?.blob === bookBlob ? failure.text : null, handleOpenFailed };
}
