import { useEffect } from "react";

/** Пока окно открыто, нажатие мимо всех его узлов (`own`) зовёт `onOutside`. */
export function useOutsidePress(
  open: boolean,
  own: () => ReadonlyArray<Node | null | undefined>,
  onOutside: () => void,
) {
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(e: PointerEvent) {
      if (!own().some((node) => node?.contains(e.target as Node))) onOutside();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  });
}
