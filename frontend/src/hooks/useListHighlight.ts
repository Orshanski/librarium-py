import { useEffect, useRef, useState, type KeyboardEvent } from "react";

/** Подсветка строки выпадающего списка; -1 — не подсвечено ничего. */
export function useListHighlight(count: number) {
  const [highlighted, setHighlighted] = useState(-1);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (highlighted >= 0) listRef.current?.children[highlighted]?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);

  /** true — это была стрелка, подсветка сдвинута. */
  function moveByArrow(e: KeyboardEvent): boolean {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return false;
    e.preventDefault();
    if (e.key === "ArrowDown") setHighlighted((prev) => Math.min(prev + 1, count - 1));
    else setHighlighted((prev) => Math.max(prev - 1, 0));
    return true;
  }

  return { highlighted, setHighlighted, listRef, moveByArrow };
}
