import { colors } from "../../theme";
import type { BookGroup, UploadDuplicateAction } from "../upload-form.types";
import UploadFileBadge from "./UploadFileBadge";
import DuplicateActionPicker from "./DuplicateActionPicker";
import UploadGroupMetadata from "./UploadGroupMetadata";
import UploadGroupHeader from "./UploadGroupHeader";
import UploadOutcome from "./UploadOutcome";
import { duplicateAction, groupMetadata, hasRepeatedFormat, shownCoverUrl, similarBook } from "../upload-form.helpers";

function cardStyle(group: BookGroup, isMergeSource: boolean, isMergeTarget: boolean): React.CSSProperties {
  const accentSoft = "rgba(249, 190, 3, 0.4)";
  let borderColor: string;
  if (group.outcome) borderColor = group.outcome.status === "failed" ? "rgba(239, 68, 68, 0.4)" : colors.border;
  else if (isMergeSource) borderColor = "rgba(249, 190, 3, 0.6)";
  else if (isMergeTarget) borderColor = accentSoft;
  else if (similarBook(group)) borderColor = accentSoft;
  else if (hasRepeatedFormat(group)) borderColor = "rgba(239, 68, 68, 0.4)";
  else borderColor = colors.border;

  let backgroundColor: string;
  if (isMergeSource) backgroundColor = "rgba(249, 190, 3, 0.04)";
  else if (isMergeTarget) backgroundColor = "rgba(249, 190, 3, 0.02)";
  else backgroundColor = "rgba(255, 255, 255, 0.02)";

  return {
    border: `1px solid ${borderColor}`,
    borderRadius: 8, padding: 16,
    backgroundColor,
    borderStyle: isMergeTarget ? "dashed" : "solid",
    cursor: isMergeTarget ? "pointer" : "default",
    transition: "all 0.15s",
  };
}

interface Props {
  group: BookGroup;
  isMergeSource: boolean;
  isMergeTarget: boolean;
  showMergeButton: boolean;
  /** «Сохранить» нажато: карточка показывает итог, менять её нельзя. */
  saveStarted: boolean;
  /** Какая-то из книг ещё сохраняется. */
  saving: boolean;
  onRetry: () => void;
  onStartMerge: () => void;
  onCancelMerge: () => void;
  onPickAsTarget: () => void;
  onRemoveGroup: () => void;
  onRemoveFile: (fileId: string) => void;
  onSetDuplicateAction: (action: UploadDuplicateAction) => void;
}

export default function UploadGroupCard({
  group, isMergeSource, isMergeTarget, showMergeButton, saveStarted, saving,
  onRetry, onStartMerge, onCancelMerge, onPickAsTarget,
  onRemoveGroup, onRemoveFile, onSetDuplicateAction,
}: Readonly<Props>) {
  const metadata = groupMetadata(group);
  const similar = similarBook(group);
  // In merge-target mode the whole card is a single big button — no nested
  // buttons allowed (HTML forbids button-in-button), so file ✕ and the
  // duplicate-action picker are hidden until the user finishes merge selection.
  const cardChildren = (
    <>
      {!saveStarted && (
        <UploadGroupHeader
          isMergeSource={isMergeSource}
          isMergeTarget={isMergeTarget}
          showMergeButton={showMergeButton}
          onStartMerge={onStartMerge}
          onCancelMerge={onCancelMerge}
          onRemoveGroup={onRemoveGroup}
        />
      )}

      {isMergeSource && (
        <div style={{
          padding: "8px 12px", borderRadius: 6,
          background: "rgba(249, 190, 3, 0.08)",
          border: "1px solid rgba(249, 190, 3, 0.2)",
          fontSize: 13, color: colors.accent, marginBottom: 12,
        }}>
          Выберите карточку для объединения ↓
        </div>
      )}

      {/* Files list */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        {group.files.map((f) => (
          <UploadFileBadge
            key={f.id}
            file={f}
            showRemove={!saveStarted && !isMergeTarget && group.files.length > 1}
            onRemove={() => onRemoveFile(f.id)}
          />
        ))}
      </div>

      {/* Duplicate format warning */}
      {!saveStarted && hasRepeatedFormat(group) && (
        <div style={{
          padding: "8px 12px", borderRadius: 6,
          backgroundColor: "rgba(239, 68, 68, 0.08)",
          border: "1px solid rgba(239, 68, 68, 0.2)",
          fontSize: 13, color: "#ef4444", marginBottom: 8,
        }}>
          Одинаковый формат — дубликат будет пропущен
        </div>
      )}

      {/* DB duplicate — user chooses action (hidden in merge-target mode) */}
      {!saveStarted && !isMergeTarget && similar && (
        <DuplicateActionPicker
          duplicate={similar}
          duplicateAction={duplicateAction(group)}
          onAction={onSetDuplicateAction}
        />
      )}

      {/* Metadata + cover */}
      {metadata && <UploadGroupMetadata metadata={metadata} coverUrl={shownCoverUrl(group)} />}

      {saveStarted && <UploadOutcome group={group} retryDisabled={saving} onRetry={onRetry} />}
    </>
  );

  if (isMergeTarget) {
    return (
      <button
        type="button"
        data-testid="upload-group"
        onClick={onPickAsTarget}
        style={{
          ...cardStyle(group, isMergeSource, isMergeTarget),
          // Reset native <button> defaults so the card looks identical to <div>:
          font: "inherit", color: "inherit", textAlign: "left",
          width: "100%", display: "block",
        }}
      >
        {cardChildren}
      </button>
    );
  }

  return (
    <div data-testid="upload-group" style={cardStyle(group, isMergeSource, isMergeTarget)}>
      {cardChildren}
    </div>
  );
}
