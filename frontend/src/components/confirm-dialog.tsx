import { createPortal } from "react-dom";
import { buttonLook, colors, dialogSurface } from "../theme";

export default function ConfirmDialog({
  message,
  onConfirm,
  onCancel,
  confirmLabel = "Удалить",
  items,
}: Readonly<{
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
  confirmLabel?: string;
  /** Что именно затронет действие; список прокручивается сам. */
  items?: { id: number; name: string }[];
}>) {
  // В document.body: внутри чужого слоя затемнение не накрыло бы всё, что выше него.
  return createPortal(
    <>
      <div onClick={onCancel} style={{ position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.6)", zIndex: 300 }} />
      <div style={{
        ...dialogSurface,
        // Со списком окно выше: иначе не помещается на iPad горизонтально.
        position: "fixed", top: items ? "20vh" : "30vh", left: "50%", transform: "translateX(-50%)",
        width: 360, padding: "24px 28px", zIndex: 301,
      }}>
        <div style={{ fontSize: 15, color: colors.text, marginBottom: items ? 16 : 24, lineHeight: 1.5 }}>
          {message}
        </div>
        {items && (
          <div style={{
            fontSize: 13, lineHeight: 1.9, color: colors.textSecondary,
            maxHeight: "40vh", overflowY: "auto", marginBottom: 24,
          }}>
            {items.map((item) => <div key={item.id}>{item.name}</div>)}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button onClick={onCancel} style={{
            ...buttonLook.unselected,
            padding: "8px 20px", fontSize: 13, fontFamily: "inherit", borderRadius: 6, cursor: "pointer",
          }}>
            Отмена
          </button>
          <button data-testid="confirm-dialog-submit" onClick={onConfirm} style={{
            padding: "8px 20px", fontSize: 13, fontFamily: "inherit", borderRadius: 6,
            border: "none", backgroundColor: colors.danger, color: "#fff",
            cursor: "pointer", fontWeight: 600,
          }}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
