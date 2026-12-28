import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import ConfirmDialog from "./confirm-dialog";
import DesktopBookEditForm from "./desktop/desktop-book-edit-form";
import { BookEditFormProps, MetadataPayload, NamedOption, TagOption } from "./book-edit-form.types";
import type { ListOrigin } from "./breadcrumb-origin";
import { fetchCoverProxy } from "../api/endpoints/metadata";
import { uploadCover, type CoverUploadResponse } from "../api/endpoints/covers";
import { deleteTempUpload, uploadBookFile } from "@/api/endpoints/upload";
import { failureText } from "@/api/error-reason";
import { useTempUpload } from "@/hooks/useTempUpload";
import { formatSize } from "@/utils/format-size";

/** Split a comma-separated string into trimmed non-empty array. */
function splitCsv(s: string | null | undefined): string[] {
  if (!s) return [];
  return s.split(",").map((x) => x.trim()).filter(Boolean);
}

export default function BookEditForm({ book, formats: initialFormats, isbn: initialIsbn, options, onSave, editOrigin }: Readonly<BookEditFormProps>) {
  const navigate = useNavigate();
  const uploadTemp = useTempUpload(uploadBookFile);
  const [title, setTitle] = useState(book.title);
  const [authors, setAuthors] = useState<string[]>(() => book.authors.map((a) => a.name));
  const [authorSearch, setAuthorSearch] = useState("");
  const [seriesName, setSeriesName] = useState(book.series?.name ?? "");
  const [seriesNumber, setSeriesNumber] = useState(book.seriesNumber?.toString() || "");
  const [description, setDescription] = useState(book.description || "");
  const [tags, setTags] = useState<string[]>(() => book.tags.map((t) => t.name));
  const [tagSearch, setTagSearch] = useState("");
  const [language, setLanguage] = useState(book.language ?? "");
  const [publisher, setPublisher] = useState(book.publisher || "");
  const [pubDate, setPubDate] = useState(book.pubDate || "");
  const [isbn, setIsbn] = useState(initialIsbn || "");
  const [formats, setFormats] = useState(initialFormats);
  const [showMetadataSearch, setShowMetadataSearch] = useState(false);
  const [saving, setSaving] = useState(false);
  // Сколько файлов и сколько обложек сейчас грузится.
  const [filesOnWay, setFilesOnWay] = useState(0);
  const [coversOnWay, setCoversOnWay] = useState(0);
  const cancelledRef = useRef(false);
  const [deleteFormatConfirm, setDeleteFormatConfirm] = useState<string | null>(null);
  const [coverTempId, setCoverTempId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [coverUrl, setCoverUrl] = useState(book.coverPath);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [pendingAddFormats, setPendingAddFormats] = useState<{ tempId: string; format: string; size: number }[]>([]);
  const [pendingDeleteFormats, setPendingDeleteFormats] = useState<string[]>([]);
  // Загрузка могла начаться раньше, чем закончилась другая: сверяться надо с тем, что в форме сейчас.
  const formatsRef = useRef(formats);
  formatsRef.current = formats;
  const coverTempIdRef = useRef(coverTempId);
  coverTempIdRef.current = coverTempId;

  const seriesOptions = options?.series.map((s: NamedOption) => ({ value: s.name })) || [];
  const languageOptions = options?.languages.map((l) => ({ value: l.name })) || [];
  const publisherOptions = options?.publishers.map((p: string) => ({ value: p })) || [];
  const allTags = options?.tags.map((t: TagOption) => ({ name: t.name, bookCount: t.bookCount ?? 0 })) || [];
  const allAuthors = options?.authors.map((a: NamedOption) => ({ value: a.name })) || [];

  function reportFailure(failed: string, err: unknown) {
    if (!cancelledRef.current) alert(failureText(failed, err));
  }

  async function uploadFile(file: File) {
    setFilesOnWay((n) => n + 1);
    try {
      const data = await uploadTemp(file);
      if (cancelledRef.current) {
        await deleteTempUpload(data.tempId);
        return;
      }
      if (formatsRef.current.some((f) => f.format === data.format)) {
        // Тем же текстом отказывает сервер: `formats_taken_error` в book_file_writer.py.
        alert(`Формат ${data.format} уже есть. Удалите старый перед загрузкой нового`);
        await deleteTempUpload(data.tempId);
        return;
      }

      setPendingAddFormats((prev) => [...prev, { tempId: data.tempId, format: data.format, size: file.size }]);
      setFormats((prev) => [...prev, { format: data.format, size: formatSize(file.size) }]);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") return;
      reportFailure("Не удалось загрузить файл", err);
    } finally {
      setFilesOnWay((n) => n - 1);
    }
  }

  function chooseCover(uploaded: CoverUploadResponse) {
    if (cancelledRef.current) {
      void deleteTempUpload(uploaded.coverTempId);
      return;
    }
    if (coverTempIdRef.current) void deleteTempUpload(coverTempIdRef.current);
    setCoverUrl(uploaded.tempCoverUrl);
    setCoverTempId(uploaded.coverTempId);
  }

  async function applyMetadata(data: MetadataPayload) {
    if (data.title) setTitle(data.title);
    if (data.authors) setAuthors(splitCsv(data.authors));
    if (data.description) setDescription(data.description);
    if (data.publisher) setPublisher(data.publisher);
    if (data.pubDate) setPubDate(data.pubDate);
    if (data.isbn) setIsbn(data.isbn);
    if (data.tags) setTags(splitCsv(data.tags));
    if (data.series) setSeriesName(data.series);
    if (data.seriesNumber) setSeriesNumber(data.seriesNumber);

    if (data.coverUrl) {
      setCoversOnWay((n) => n + 1);
      try {
        const blob = await fetchCoverProxy(data.coverUrl);
        const res = await uploadCover(book.id, blob, "cover.jpg");
        chooseCover(res);
      } catch (err) {
        reportFailure("Не удалось загрузить обложку из метаданных", err);
      } finally {
        setCoversOnWay((n) => n - 1);
      }
    }
    setShowMetadataSearch(false);
  }

  async function handleCoverInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCoversOnWay((n) => n + 1);
    try {
      const res = await uploadCover(book.id, file);
      chooseCover(res);
    } catch (err) {
      reportFailure("Не удалось загрузить обложку", err);
    } finally {
      setCoversOnWay((n) => n - 1);
      e.target.value = "";
    }
  }

  async function handleSaveForm() {
    if (!onSave) return;
    setSaving(true);
    try {
      await onSave({
        title,
        authors,
        series: seriesName || null,
        seriesNumber: seriesNumber || null,
        description,
        tags,
        language,
        publisher: publisher || null,
        pubDate: pubDate || null,
        isbn: isbn || null,
        addFormats: pendingAddFormats.map(p => p.tempId),
        deleteFormats: pendingDeleteFormats,
        coverTempId,
      });
    } catch (err: unknown) {
      alert(failureText("Не удалось сохранить книгу", err));
    } finally {
      setSaving(false);
    }
  }

  async function handleCancel() {
    cancelledRef.current = true;
    const cancelTarget: ListOrigin =
      editOrigin?.bookOrigin ?? { type: "catalog", url: "/", label: "Каталог" };

    const uploaded = pendingAddFormats.map((p) => p.tempId);
    if (coverTempId) uploaded.push(coverTempId);
    await Promise.all(uploaded.map(deleteTempUpload));
    navigate(`/book/${book.id}`, { replace: true, state: { origin: cancelTarget } });
  }

  const viewProps = {
    book,
    title,
    authors,
    authorSearch,
    seriesName,
    seriesNumber,
    description,
    tags,
    tagSearch,
    language,
    publisher,
    pubDate,
    isbn,
    formats,
    showMetadataSearch,
    saving,
    uploading: filesOnWay > 0,
    uploadingCover: coversOnWay > 0,
    dragOver,
    coverUrl,
    seriesOptions,
    languageOptions,
    publisherOptions,
    allTags,
    allAuthors,
    fileInputRef,
    coverInputRef,
    onSetTitle: setTitle,
    onSetAuthorSearch: setAuthorSearch,
    onAddAuthor: (value: string) => {
      if (value && !authors.includes(value)) {
        setAuthors((prev) => [...prev, value]);
      }
      setAuthorSearch("");
    },
    onRemoveAuthor: (value: string) => setAuthors((prev) => prev.filter((author) => author !== value)),
    onSetSeriesName: setSeriesName,
    onSetSeriesNumber: setSeriesNumber,
    onSetDescription: setDescription,
    onSetTagSearch: setTagSearch,
    onAddTag: (value: string) => {
      if (value && !tags.includes(value)) {
        setTags((prev) => [...prev, value]);
      }
      setTagSearch("");
    },
    onRemoveTag: (value: string) => setTags((prev) => prev.filter((tag) => tag !== value)),
    onSetLanguage: setLanguage,
    onSetPublisher: setPublisher,
    onSetPubDate: setPubDate,
    onSetIsbn: setIsbn,
    onToggleMetadataSearch: () => setShowMetadataSearch((value) => !value),
    onApplyMetadata: applyMetadata,
    onCloseMetadataSearch: () => setShowMetadataSearch(false),
    onChooseCover: () => coverInputRef.current?.click(),
    onCoverInputChange: handleCoverInputChange,
    onChooseFile: () => fileInputRef.current?.click(),
    onFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.files?.[0]) void uploadFile(e.target.files[0]);
      e.target.value = "";
    },
    onDropFile: (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragOver(false);
      if (e.dataTransfer.files[0]) void uploadFile(e.dataTransfer.files[0]);
    },
    onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragOver(true);
    },
    onDragLeave: () => setDragOver(false),
    onDeleteFormat: (format: string) => setDeleteFormatConfirm(format),
    onSaveForm: handleSaveForm,
    onCancel: handleCancel,
  };

  return (
    <>
      <DesktopBookEditForm {...viewProps} />
      {deleteFormatConfirm && (
        <ConfirmDialog
          message={`Удалить файл ${deleteFormatConfirm}?`}
          onCancel={() => setDeleteFormatConfirm(null)}
          onConfirm={async () => {
            const fmt = deleteFormatConfirm!;
            const pendingIdx = pendingAddFormats.findIndex(p => p.format === fmt);
            if (pendingIdx >= 0) {
              await deleteTempUpload(pendingAddFormats[pendingIdx].tempId);
              setPendingAddFormats(prev => prev.filter((_, i) => i !== pendingIdx));
            } else {
              setPendingDeleteFormats(prev => [...prev, fmt]);
            }
            setFormats(prev => prev.filter(x => x.format !== fmt));
            setDeleteFormatConfirm(null);
          }}
        />
      )}
    </>
  );
}
