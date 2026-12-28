import type { CSSProperties } from "react";
import { colors } from "../theme";

export default function ResetFiltersButton({
  onClick,
  style,
}: Readonly<{ onClick: () => void; style: CSSProperties }>) {
  return (
    <button
      onClick={onClick}
      style={{
        background: "none",
        border: "none",
        fontSize: 12,
        color: colors.textDim,
        cursor: "pointer",
        fontFamily: "inherit",
        ...style,
      }}
    >
      Сбросить все
    </button>
  );
}
