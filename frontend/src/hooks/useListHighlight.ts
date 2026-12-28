import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";

/** Подсветка строки выпадающего списка; `highlighted` — её индекс от нуля, -1 — не подсвечено ничего. */
export function useListHighlight<T>(rows: readonly T[]) {
  const [highlighted, setHighlighted] = useState(-1);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (highlighted >= 0) listRef.current?.children[highlighted]?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);

  const clearHighlight = useCallback(() => setHighlighted(-1), []);

  /** true — это была стрелка, подсветка сдвинута. */
  function moveByArrow(e: KeyboardEvent): boolean {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return false;
    e.preventDefault();
    if (e.key === "ArrowDown") setHighlighted((prev) => Math.min(prev + 1, rows.length - 1));
    else setHighlighted((prev) => Math.max(prev - 1, 0));
    return true;
  }

  const highlightedRow: T | undefined = rows[highlighted];

  return { highlighted, highlightedRow, setHighlighted, clearHighlight, listRef, moveByArrow };
}
