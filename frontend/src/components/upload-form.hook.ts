import { useRef, useState } from "react";
import { deleteTempUpload, createBookFromUpload, type UploadMetadata } from "@/api/endpoints/upload";
import { addFormats } from "@/api/endpoints/books";
import { errorReason } from "@/api/error-reason";
import type { BookGroup, ReadyEntry, SaveOutcome, UploadDuplicateAction, UploadEntry } from "./upload-form.types";
import {
  coverFile, duplicateAction, groupMetadata, mergeGroups, placeArrived, similarBook, splitByFormat, updateFileInGroups,
} from "./upload-form.helpers";
import { formatSize } from "@/utils/format-size";
import { useTempUpload } from "@/hooks/useTempUpload";

async function saveGroup(g: BookGroup, metadata: UploadMetadata): Promise<SaveOutcome> {
  const { kept, repeated } = splitByFormat(g);
  const files = { tempIds: kept.map((f) => f.tempId), coverTempId: coverFile(g)?.tempId ?? null };
  const skipped = repeated.map((f) => f.format);
  const similar = similarBook(g);
  try {
    if (similar && duplicateAction(g) === "add-format") {
      const added = await addFormats(similar.id, files);
      skipped.push(...added.skipped);
    } else {
      await createBookFromUpload(files, metadata);
    }
    return { status: "saved", skipped: [...new Set(skipped)] };
  } catch (err) {
    console.warn("Failed to save uploaded book:", err);
    return { status: "failed", reason: errorReason(err) };
  }
}

function deleteTemp(file: UploadEntry) {
  if (file.status !== "ready") return;
  deleteTempUpload(file.tempId).catch((err) => console.warn("Upload cleanup failed:", err));
}

export function useUploadGroups() {
  const uploadTemp = useTempUpload();
  const [groups, setGroups] = useState<BookGroup[]>([]);
  // Загрузка кончается спустя несколько перерисовок: ей нужен список, какой он на этот момент.
  const latest = useRef(groups);
  const [mergeSource, setMergeSource] = useState<string | null>(null);

  function change(update: (current: BookGroup[]) => BookGroup[]) {
    latest.current = update(latest.current);
    setGroups(latest.current);
  }

  function handleFiles(fileList: FileList) {
    const accepted = Array.from(fileList).filter((f) => {
      const ext = f.name.split(".").pop()?.toLowerCase();
      return ["fb2", "epub", "pdf", "zip"].includes(ext || "");
    });
    for (const file of accepted) {
      const id = crypto.randomUUID();
      const entry: UploadEntry = {
        id, name: file.name, size: formatSize(file.size),
        format: file.name.split(".").pop()?.toUpperCase() || "???", status: "uploading", progress: 0,
      };
      change((prev) => [...prev, { key: id, files: [entry], duplicateActions: {}, outcome: null }]);
      uploadFile(entry, file);
    }
  }

  async function uploadFile({ id, name, size, format }: UploadEntry, file: File) {
    try {
      const result = await uploadTemp(file, {
        onProgress: (progress) => change((prev) => updateFileInGroups(prev, id, (f) => (
          f.status === "uploading" ? { ...f, progress } : f
        ))),
      });
      const entry: ReadyEntry = { ...result, id, name, size, status: "ready" };
      const removed = !latest.current.some((g) => g.files.some((f) => f.id === id));
      if (removed) deleteTemp(entry);
      else change((prev) => placeArrived(prev, entry));
    } catch (e: unknown) {
      change((prev) => updateFileInGroups(prev, id, () => ({
        id, name, size, format, status: "error", error: errorReason(e).text,
      })));
    }
  }

  function remove(isRemoved: (group: BookGroup, file: UploadEntry) => boolean) {
    for (const g of latest.current) {
      g.files.filter((f) => isRemoved(g, f)).forEach(deleteTemp);
    }
    change((prev) => prev
      .map((g) => ({ ...g, files: g.files.filter((f) => !isRemoved(g, f)) }))
      .filter((g) => g.files.length > 0));
  }

  async function save(targets: BookGroup[]) {
    const setOutcome = (keys: string[], outcome: SaveOutcome) =>
      change((prev) => prev.map((g) => keys.includes(g.key) ? { ...g, outcome } : g));

    const loaded = targets.flatMap((group) => {
      const metadata = groupMetadata(group);
      return metadata ? [{ group, metadata }] : [];
    });
    setOutcome(loaded.map(({ group }) => group.key), { status: "saving" });
    for (const { group, metadata } of loaded) {
      setOutcome([group.key], await saveGroup(group, metadata));
    }
  }

  async function saveAll() {
    setMergeSource(null);
    await save(groups);
  }

  async function retry(key: string) {
    await save(groups.filter((g) => g.key === key));
  }

  function mergeInto(targetKey: string) {
    change((prev) => {
      const source = prev.find((g) => g.key === mergeSource);
      const target = prev.find((g) => g.key === targetKey);
      if (!source || !target || source === target) return prev;
      return prev.filter((g) => g !== source).map((g) => g === target ? mergeGroups(target, source) : g);
    });
    setMergeSource(null);
  }

  function setDuplicateAction(key: string, action: UploadDuplicateAction) {
    change((prev) => prev.map((g) => {
      const similar = g.key === key ? similarBook(g) : null;
      return similar ? { ...g, duplicateActions: { ...g.duplicateActions, [similar.id]: action } } : g;
    }));
  }

  return {
    groups,
    // Выбранную карточку могли убрать, или она присоединилась к другой.
    mergeSource: groups.some((g) => g.key === mergeSource) ? mergeSource : null,
    handleFiles, saveAll, retry, setMergeSource, mergeInto, setDuplicateAction,
    removeFile: (fileId: string) => remove((_group, file) => file.id === fileId),
    removeGroup: (key: string) => remove((group) => group.key === key),
    clearAll: () => remove(() => true),
  };
}
