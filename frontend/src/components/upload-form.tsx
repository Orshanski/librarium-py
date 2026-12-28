import { useUploadGroups } from "./upload-form.hook";
import { groupMetadata, needsDuplicateAction } from "./upload-form.helpers";
import UploadDropZone from "./upload-form/UploadDropZone";
import UploadGroupCard from "./upload-form/UploadGroupCard";
import UploadActions from "./upload-form/UploadActions";

export default function UploadForm() {
  const {
    groups, mergeSource,
    handleFiles, removeFile, removeGroup, saveAll, retry,
    setMergeSource, mergeInto, setDuplicateAction, clearAll,
  } = useUploadGroups();

  const saveStarted = groups.some((g) => g.outcome !== null);
  const saving = groups.some((g) => g.outcome?.status === "saving");
  const readyCount = groups.filter((g) => groupMetadata(g) !== null).length;
  const uploading = groups.some((g) => g.files.some((f) => f.status === "uploading"));

  return (
    <div style={{ maxWidth: 700 }}>
      {!saveStarted && <UploadDropZone groupsCount={groups.length} onFiles={handleFiles} />}

      {/* Book groups */}
      {groups.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {groups.map((g) => (
            <UploadGroupCard
              key={g.key}
              group={g}
              isMergeSource={mergeSource === g.key}
              isMergeTarget={!!mergeSource && mergeSource !== g.key}
              showMergeButton={groups.length > 1}
              saveStarted={saveStarted}
              saving={saving}
              onRetry={() => retry(g.key)}
              onStartMerge={() => setMergeSource(g.key)}
              onCancelMerge={() => setMergeSource(null)}
              onPickAsTarget={() => mergeInto(g.key)}
              onRemoveGroup={() => removeGroup(g.key)}
              onRemoveFile={removeFile}
              onSetDuplicateAction={(action) => setDuplicateAction(g.key, action)}
            />
          ))}

          <UploadActions
            saved={saveStarted && !saving}
            allSaved={groups.every((g) => g.outcome?.status === "saved")}
            saving={saving}
            uploading={uploading}
            readyCount={readyCount}
            saveDisabledExtra={groups.some(needsDuplicateAction)}
            onSave={saveAll}
            onCancel={clearAll}
            onResetSaved={clearAll}
          />
        </div>
      )}
    </div>
  );
}
