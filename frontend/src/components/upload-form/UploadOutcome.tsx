import { colors } from "../../theme";
import type { BookGroup } from "../upload-form.types";

interface Props {
  group: BookGroup;
  retryDisabled: boolean;
  onRetry: () => void;
}

/** Итог сохранения книги под её карточкой. */
export default function UploadOutcome({ group, retryDisabled, onRetry }: Readonly<Props>) {
  const { outcome } = group;
  const rowStyle = { display: "flex", alignItems: "center", flexWrap: "wrap", gap: 12, marginTop: 12, fontSize: 13 } as const;

  if (outcome === null) {
    const names = group.files.map((f) => f.name).join(", ");
    return <div style={{ ...rowStyle, color: colors.danger }}>Не сохранена. Файл не загрузился: {names}</div>;
  }
  if (outcome.status === "saving") {
    return <div style={{ ...rowStyle, color: colors.textDim }}>Сохраняется…</div>;
  }
  if (outcome.status === "saved") {
    return (
      <div style={rowStyle}>
        <span style={{ color: colors.success }}>Сохранена</span>
        {outcome.skipped.length > 0 && (
          <span style={{ color: colors.textDim }}>
            {outcome.skipped.length === 1
              ? `${outcome.skipped[0]} пропущен: такой формат уже есть`
              : `${outcome.skipped.join(", ")} пропущены: такие форматы уже есть`}
          </span>
        )}
      </div>
    );
  }
  return (
    <div style={rowStyle}>
      <span style={{ color: colors.danger }}>Не сохранена. {outcome.reason.text}</span>
      {outcome.reason.canRetry && (
        <button
          onClick={onRetry}
          disabled={retryDisabled}
          style={{
            padding: "4px 12px", fontSize: 12, fontFamily: "inherit", borderRadius: 4,
            border: `1px solid ${colors.accent}`, background: "transparent", color: colors.accent,
            cursor: retryDisabled ? "default" : "pointer", opacity: retryDisabled ? 0.5 : 1,
          }}
        >
          Повторить
        </button>
      )}
    </div>
  );
}
