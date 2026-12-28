import type { CSSProperties, ReactNode } from "react";
import { buttonLook } from "../theme";

/** Кнопка выбора в настройках читалки: вкладка, вариант или включённое свойство. */
export default function ReaderChoiceButton({
  active,
  onClick,
  children,
  style,
}: Readonly<{
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  style?: CSSProperties;
}>) {
  return (
    <button
      onClick={onClick}
      style={{
        ...(active ? buttonLook.dimGoldFilled : buttonLook.unselected),
        borderRadius: 6,
        padding: "6px 12px",
        fontSize: 13,
        fontFamily: "inherit",
        cursor: "pointer",
        ...style,
      }}
    >
      {children}
    </button>
  );
}
