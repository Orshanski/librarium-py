import type { CSSProperties, Ref } from "react";
import { pillLook } from "../theme";

/** Кнопка фильтра: с выбором — «✕», снимающий его, без выбора — «▾». */
export default function FilterChip({
  label,
  active,
  onClick,
  onClear,
  style,
  iconStyle,
  buttonRef,
}: Readonly<{
  label: string;
  active: boolean;
  onClick: () => void;
  onClear: () => void;
  style: CSSProperties;
  iconStyle?: CSSProperties;
  buttonRef?: Ref<HTMLButtonElement>;
}>) {
  return (
    <button
      ref={buttonRef}
      onClick={onClick}
      style={{
        ...(active ? pillLook.selected : pillLook.unselected),
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        fontSize: 13,
        fontFamily: "inherit",
        borderRadius: 16,
        cursor: "pointer",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {label}
      {active ? (
        <span
          onClick={(e) => {
            e.stopPropagation();
            onClear();
          }}
          style={{ fontSize: 12, cursor: "pointer", ...iconStyle }}
        >
          ✕
        </span>
      ) : (
        <span style={{ fontSize: 10, ...iconStyle }}>▾</span>
      )}
    </button>
  );
}
