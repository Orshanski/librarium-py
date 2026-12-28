import { useId } from "react";
import { useUploadFormats } from "@/hooks/useTempUpload";
import { colors } from "../../theme";
import MetadataSearch from "../metadata-search";
import Combobox from "../combobox";
import NoCover from "../no-cover";
import BookEditTokenField from "../book-edit-token-field";
import { BookEditViewProps } from "../book-edit-form.types";
import { sharedBookEditButtonStyle, sharedBookEditInputStyle, sharedBookEditLabelStyle } from "../book-edit-form.styles";

const inputStyle: React.CSSProperties = {
  ...sharedBookEditInputStyle,
  borderRadius: 6,
  padding: "8px 12px",
  fontSize: 14,
};

const labelStyle: React.CSSProperties = {
  ...sharedBookEditLabelStyle,
  fontSize: 12,
};

const btnStyle: React.CSSProperties = {
  ...sharedBookEditButtonStyle,
  borderRadius: 6,
  padding: "8px 16px",
  fontSize: 13,
};

export default function DesktopBookEditForm({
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
  uploading,
  uploadingCover,
  dragOver,
  coverUrl,
  seriesOptions,
  languageOptions,
  publisherOptions,
  allTags,
  allAuthors,
  fileInputRef,
  coverInputRef,
  onSetTitle,
  onSetAuthorSearch,
  onAddAuthor,
  onRemoveAuthor,
  onSetSeriesName,
  onSetSeriesNumber,
  onSetDescription,
  onSetTagSearch,
  onAddTag,
  onRemoveTag,
  onSetLanguage,
  onSetPublisher,
  onSetPubDate,
  onSetIsbn,
  onToggleMetadataSearch,
  onApplyMetadata,
  onCloseMetadataSearch,
  onChooseCover,
  onCoverInputChange,
  onChooseFile,
  onFileInputChange,
  onDropFile,
  onDragOver,
  onDragLeave,
  onDeleteFormat,
  onSaveForm,
  onCancel,
}: Readonly<BookEditViewProps>) {
  const uploadFormats = useUploadFormats();
  const titleId = useId();
  const authorsId = useId();
  const seriesId = useId();
  const seriesNumberId = useId();
  const descriptionId = useId();
  const tagsId = useId();
  const languageId = useId();
  const pubDateId = useId();
  const publisherId = useId();
  const isbnId = useId();
  const saveDisabled = saving || uploading || uploadingCover;

  return (
    <div style={{ display: "flex", gap: 40, alignItems: "flex-start" }}>
      <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", gap: 12 }}>
        <div
          style={{
            width: 260,
            height: 390,
            borderRadius: 4,
            overflow: "hidden",
            backgroundColor: colors.bg,
          }}
        >
          {!coverUrl ? <NoCover title={book.title} /> : (
            <img
              src={coverUrl}
              alt={book.title}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                objectPosition: "top",
                display: "block",
              }}
            />
          )}
        </div>

        <button
          onClick={onChooseCover}
          style={{ ...btnStyle, borderColor: "rgba(249, 190, 3, 0.3)", color: colors.accent }}
        >
          {uploadingCover ? "Загрузка..." : "Заменить обложку"}
        </button>
        <input
          ref={coverInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => { void onCoverInputChange(e); }}
        />

        <div>
          <div style={labelStyle}>Файлы</div>
          {formats.map((f) => (
            <div
              key={f.format}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "6px 0",
                fontSize: 13,
                color: colors.textSecondary,
                borderBottom: `1px solid ${colors.border}`,
              }}
            >
              <span>{f.format} — {f.size}</span>
              {formats.length > 1 && (
                <button
                  onClick={() => onDeleteFormat(f.format)}
                  style={{
                    background: "none",
                    border: "none",
                    color: colors.danger,
                    cursor: "pointer",
                    fontSize: 12,
                    fontFamily: "inherit",
                  }}
                >
                  Удалить
                </button>
              )}
            </div>
          ))}
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={onChooseFile}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onChooseFile();
            }
          }}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDropFile}
          style={{
            border: `2px dashed ${dragOver ? colors.accent : colors.border}`,
            borderRadius: 6,
            padding: 16,
            textAlign: "center",
            cursor: "pointer",
            backgroundColor: dragOver ? "rgba(249, 190, 3, 0.05)" : "transparent",
          }}
        >
          <div style={{ fontSize: 13, color: colors.textDim, marginBottom: 4 }}>
            {uploading ? "Загрузка..." : "Добавить файл"}
          </div>
          {uploadFormats.hint && <div style={{ fontSize: 11, color: colors.textDim }}>{uploadFormats.hint}</div>}
          <input
            ref={fileInputRef}
            type="file"
            accept={uploadFormats.accept}
            style={{ display: "none" }}
            onChange={onFileInputChange}
          />
        </div>
      </div>

      <div style={{ width: 520, flexShrink: 0 }}>
        <div style={{ marginBottom: 16 }}>
          <label style={labelStyle} htmlFor={titleId}>Название</label>
          <input id={titleId} style={inputStyle} value={title} onChange={(e) => onSetTitle(e.target.value)} />
        </div>

        <div style={{ marginBottom: 16 }}>
          <label style={labelStyle} htmlFor={authorsId}>Авторы</label>
          <BookEditTokenField
            id={authorsId}
            values={authors}
            searchValue={authorSearch}
            options={allAuthors}
            placeholder="Найти или добавить автора..."
            testId="book-edit-token-field-authors"
            onSearchChange={onSetAuthorSearch}
            onAdd={onAddAuthor}
            onRemove={onRemoveAuthor}
          />
        </div>

        <div style={{ display: "flex", gap: 12, marginBottom: 16 }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle} htmlFor={seriesId}>Серия</label>
            <Combobox
              id={seriesId}
              value={seriesName}
              onChange={onSetSeriesName}
              options={seriesOptions}
              placeholder="Введите или выберите..."
            />
          </div>
          <div style={{ width: 80 }}>
            <label style={labelStyle} htmlFor={seriesNumberId}>Номер</label>
            <input
              id={seriesNumberId}
              type="number"
              step="0.1"
              style={inputStyle}
              value={seriesNumber}
              onChange={(e) => onSetSeriesNumber(e.target.value)}
            />
          </div>
        </div>

        <div style={{ marginBottom: 16 }}>
          <label style={labelStyle} htmlFor={descriptionId}>Описание</label>
          <textarea
            id={descriptionId}
            style={{ ...inputStyle, minHeight: 120, resize: "vertical" }}
            value={description}
            onChange={(e) => onSetDescription(e.target.value)}
          />
        </div>

        <div style={{ marginBottom: 16 }}>
          <label style={labelStyle} htmlFor={tagsId}>Жанры / теги</label>
          <BookEditTokenField
            id={tagsId}
            values={tags}
            searchValue={tagSearch}
            options={allTags.map((t) => ({ value: t.name, hint: String(t.bookCount) }))}
            placeholder="Найти или добавить жанр..."
            testId="book-edit-token-field-tags"
            onSearchChange={onSetTagSearch}
            onAdd={onAddTag}
            onRemove={onRemoveTag}
          />
        </div>

        <div style={{ display: "flex", gap: 12, marginBottom: 16 }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle} htmlFor={languageId}>Язык</label>
            <Combobox
              id={languageId}
              value={language}
              onChange={onSetLanguage}
              options={languageOptions}
              placeholder="Введите или выберите..."
            />
          </div>
          <div style={{ flex: 1 }}>
            <label style={labelStyle} htmlFor={pubDateId}>Год</label>
            <input id={pubDateId} style={inputStyle} value={pubDate} onChange={(e) => onSetPubDate(e.target.value)} />
          </div>
        </div>

        <div style={{ display: "flex", gap: 12, marginBottom: 16 }}>
          <div style={{ flex: 1 }}>
            <label style={labelStyle} htmlFor={publisherId}>Издатель</label>
            <Combobox
              id={publisherId}
              value={publisher}
              onChange={onSetPublisher}
              options={publisherOptions}
              placeholder="Введите или выберите..."
            />
          </div>
          <div style={{ flex: 1 }}>
            <label style={labelStyle} htmlFor={isbnId}>ISBN</label>
            <input id={isbnId} style={inputStyle} value={isbn} onChange={(e) => onSetIsbn(e.target.value)} />
          </div>
        </div>

        <div style={{ marginTop: 24, marginBottom: 24 }}>
          <button
            onClick={onToggleMetadataSearch}
            style={{
              ...btnStyle,
              backgroundColor: showMetadataSearch ? "rgba(249, 190, 3, 0.12)" : "transparent",
              borderColor: "rgba(249, 190, 3, 0.3)",
              color: colors.accent,
            }}
          >
            {showMetadataSearch ? "Скрыть поиск" : "Найти метаданные"}
          </button>
        </div>

        {showMetadataSearch && (
          <MetadataSearch query={title} onApply={(data) => { void onApplyMetadata(data); }} onClose={onCloseMetadataSearch} />
        )}

        <div style={{ display: "flex", gap: 12, marginTop: 24 }}>
          <button
            disabled={saveDisabled}
            onClick={() => { void onSaveForm(); }}
            style={{
              ...btnStyle,
              backgroundColor: colors.accent,
              color: colors.sidebar,
              borderColor: colors.accent,
              fontWeight: 600,
              opacity: saveDisabled ? 0.5 : 1,
            }}
          >
            {saving ? "Сохранение..." : "Сохранить"}
          </button>
          <button onClick={() => { void onCancel(); }} style={btnStyle}>
            Отмена
          </button>
        </div>
      </div>
    </div>
  );
}
