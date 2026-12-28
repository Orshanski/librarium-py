import { useNavigate } from "react-router-dom";
import { colors } from "../../theme";

interface Props {
  /** Сохранение кончилось, удачно или нет. */
  saved: boolean;
  allSaved: boolean;
  saving: boolean;
  uploading: boolean;
  readyCount: number;
  saveDisabledExtra: boolean;
  onSave: () => void;
  onCancel: () => void;
  onResetSaved: () => void;
}

export default function UploadActions({
  saved, allSaved, saving, uploading, readyCount, saveDisabledExtra,
  onSave, onCancel, onResetSaved,
}: Readonly<Props>) {
  const navigate = useNavigate();
  const secondaryButtonStyle = {
    padding: "8px 20px", fontSize: 13, fontFamily: "inherit", borderRadius: 6,
    border: `1px solid ${colors.border}`, backgroundColor: "transparent",
    color: colors.textSecondary, cursor: "pointer",
  } as const;

  if (saved) {
    return (
      <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 8 }}>
        {allSaved && <span style={{ fontSize: 14, color: colors.success }}>Сохранено!</span>}
        <button onClick={() => navigate("/")} style={secondaryButtonStyle}>В каталог</button>
        <button onClick={onResetSaved} style={secondaryButtonStyle}>Загрузить ещё</button>
      </div>
    );
  }

  const nothingToSave = readyCount === 0 || uploading || saveDisabledExtra;
  const disabled = nothingToSave || saving;
  return (
    <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
      <button
        onClick={onSave}
        disabled={disabled}
        style={{
          padding: "10px 28px", fontSize: 14, fontFamily: "inherit", borderRadius: 6,
          border: "none",
          backgroundColor: nothingToSave ? colors.border : colors.accent,
          color: nothingToSave ? colors.textDim : colors.sidebar,
          cursor: disabled ? "default" : "pointer",
          fontWeight: 600, opacity: saving ? 0.7 : 1,
        }}
      >
        {saving ? "Сохранение..." : `Сохранить всё (${readyCount})`}
      </button>
      <button
        onClick={onCancel}
        disabled={saving}
        style={{
          padding: "10px 28px", fontSize: 14, fontFamily: "inherit", borderRadius: 6,
          border: `1px solid ${colors.border}`, backgroundColor: "transparent",
          color: colors.textSecondary, cursor: saving ? "default" : "pointer",
        }}
      >
        Отменить всё
      </button>
    </div>
  );
}
