import { useState } from "react";
import { deleteTempUpload, createBookFromUpload } from "@/api/endpoints/upload";
import { addFormats } from "@/api/endpoints/books";
import { errorReason } from "@/api/error-reason";
import type { BookGroup, SaveOutcome, UploadEntry, UploadDuplicateAction } from "./upload-form.types";
import {
  coverFile, groupKey, mergeMeta, splitByFormat, updateFileInGroups,
} from "./upload-form.helpers";
import { formatSize } from "@/utils/format-size";
import { useTempUpload } from "@/hooks/useTempUpload";

async function saveGroup(g: BookGroup): Promise<SaveOutcome> {
  const { kept, repeated } = splitByFormat(g.files);
  const files = { tempIds: kept.map((f) => f.tempId), coverTempId: coverFile(g)?.tempId ?? null };
  const skipped = repeated.map((f) => f.format);
  try {
    if (g.duplicate && g.duplicateAction === "add-format") {
      const added = await addFormats(g.duplicate.id, files);
      skipped.push(...added.skipped);
    } else {
      await createBookFromUpload(files, g.metadata);
    }
    return { status: "saved", skipped: [...new Set(skipped)] };
  } catch (err) {
    console.warn("Failed to save uploaded book:", err);
    return { status: "failed", reason: errorReason(err) };
  }
}

export function useUploadGroups() {
  const uploadTemp = useTempUpload();
  const [groups, setGroups] = useState<BookGroup[]>([]);
  const [mergeSource, setMergeSource] = useState<string | null>(null);

  function handleFiles(fileList: FileList) {
    const accepted = Array.from(fileList).filter((f) => {
      const ext = f.name.split(".").pop()?.toLowerCase();
      return ["fb2", "epub", "pdf", "zip"].includes(ext || "");
    });
    for (const file of accepted) {
      const id = crypto.randomUUID();
      const ext = file.name.split(".").pop()?.toUpperCase() || "???";
      const entry: UploadEntry = {
        id, tempId: "", name: file.name, size: formatSize(file.size),
        format: ext, progress: 0, status: "uploading",
      };
      setGroups((prev) => [...prev, {
        key: "__pending_" + id,
        metadata: {
          title: file.name, authors: "", series: "", seriesNumber: "",
          description: "", language: "", tags: "", publisher: "",
          pubDate: "", isbn: "",
        },
        files: [entry],
        duplicate: null,
        duplicateAction: null,
        outcome: null,
      }]);
      uploadFile(id, file);
    }
  }

  function bumpProgress(id: string, pct: number) {
    setGroups((prev) => updateFileInGroups(prev, id, (f) => ({ ...f, progress: pct })));
  }

  async function uploadFile(id: string, file: File) {
    try {
      const result = await uploadTemp(file, {
        onProgress: (pct) => bumpProgress(id, pct),
      });

      const meta = result.metadata;
      const fmt = result.format || file.name.split(".").pop()?.toUpperCase() || "???";
      const key = groupKey(meta.title, meta.authors);

      setGroups((prev) => {
        const without = prev.filter((g) => g.key !== "__pending_" + id);
        const existing = without.find((g) => g.key === key);
        const updatedEntry: UploadEntry = {
          id, tempId: result.tempId, name: file.name,
          size: formatSize(file.size), format: fmt, progress: 100, status: "ready",
          coverUrl: result.coverUrl,
        };

        if (existing) {
          return without.map((g) => g.key === key ? {
            ...g,
            files: [...g.files, updatedEntry],
            metadata: !coverFile(g) && result.coverUrl ? meta : g.metadata,
          } : g);
        }
        return [...without, {
          key,
          metadata: meta,
          files: [updatedEntry],
          duplicate: result.duplicate,
          duplicateAction: null,
          outcome: null,
        }];
      });
    } catch (e: unknown) {
      setGroups((prev) => updateFileInGroups(prev, id, (f) => ({
        ...f, status: "error" as const, error: errorReason(e).text, progress: 0,
      })));
    }
  }

  function removeFile(fileId: string) {
    setGroups((prev) => {
      const updated: BookGroup[] = [];
      for (const g of prev) {
        const file = g.files.find((f) => f.id === fileId);
        if (!file) {
          updated.push(g);
          continue;
        }
        if (file.tempId) {
          deleteTempUpload(file.tempId).catch((err) => console.warn("Upload cleanup failed:", err));
        }
        const remaining = g.files.filter((f) => f.id !== fileId);
        if (remaining.length > 0) {
          updated.push({ ...g, files: remaining });
        }
      }
      return updated;
    });
  }

  function removeGroup(key: string) {
    setGroups((prev) => {
      const group = prev.find((g) => g.key === key);
      if (group) {
        for (const f of group.files) {
          if (f.tempId) deleteTempUpload(f.tempId).catch((err) => console.warn("Upload cleanup failed:", err));
        }
      }
      return prev.filter((g) => g.key !== key);
    });
  }

  async function save(targets: BookGroup[]) {
    const setOutcome = (keys: string[], outcome: SaveOutcome) =>
      setGroups((prev) => prev.map((g) => keys.includes(g.key) ? { ...g, outcome } : g));

    setOutcome(targets.map((g) => g.key), { status: "saving" });
    for (const g of targets) {
      setOutcome([g.key], await saveGroup(g));
    }
  }

  async function saveAll() {
    setMergeSource(null);
    await save(groups.filter((g) => g.files.some((f) => f.status === "ready")));
  }

  async function retry(key: string) {
    await save(groups.filter((g) => g.key === key));
  }

  function mergeInto(targetKey: string) {
    if (!mergeSource || mergeSource === targetKey) {
      setMergeSource(null);
      return;
    }
    setGroups((prev) => {
      const source = prev.find((g) => g.key === mergeSource);
      const target = prev.find((g) => g.key === targetKey);
      if (!source || !target) return prev;
      const merged: BookGroup = {
        ...target,
        files: [...target.files, ...source.files],
        metadata: mergeMeta(target.metadata, source.metadata),
      };
      return prev.filter((g) => g.key !== mergeSource).map((g) => g.key === targetKey ? merged : g);
    });
    setMergeSource(null);
  }

  function setDuplicateAction(key: string, action: UploadDuplicateAction) {
    setGroups((prev) => prev.map((g) => g.key === key ? { ...g, duplicateAction: action } : g));
  }

  function clearAll() {
    for (const g of groups) {
      for (const f of g.files) {
        if (f.tempId) deleteTempUpload(f.tempId).catch((err) => console.warn("Upload cleanup failed:", err));
      }
    }
    setGroups([]);
  }

  return {
    groups, mergeSource,
    handleFiles, removeFile, removeGroup, saveAll, retry,
    setMergeSource, mergeInto, setDuplicateAction, clearAll,
  };
}
