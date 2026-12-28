import { useAuth } from "@/auth";
import { uploadTempFile, type UploadOptions, type UploadResponse } from "@/api/endpoints/upload";
import { TooLargeError, UnknownError } from "@/api/errors";
import { formatSize } from "@/utils/format-size";
import { fileExtension, formatNames } from "@/utils/upload-formats";

/** Загрузка файла книги; файл, который сервер заведомо не примет, не отправляется. */
export function useTempUpload() {
  const { uploadLimits } = useAuth();

  return async function upload(file: File, opts?: UploadOptions): Promise<UploadResponse> {
    if (uploadLimits) {
      const { maxUploadSize, uploadExtensions } = uploadLimits;
      if (!uploadExtensions.includes(fileExtension(file.name))) {
        // Тем же текстом отказывает сервер: `upload_file` в routers/upload.py.
        throw new UnknownError(400, `Формат файла не поддерживается, нужен ${formatNames(uploadExtensions)}`);
      }
      if (file.size > maxUploadSize) {
        // Тем же текстом отказывает сервер: `too_large` в file_size.py.
        throw new TooLargeError(
          413, `Файл слишком большой: ${formatSize(file.size)}, можно не больше ${formatSize(maxUploadSize)}`,
        );
      }
    }
    return uploadTempFile(file, opts);
  };
}

/** Что сказать о форматах у поля выбора файла и что предлагать в окне выбора; undefined — сервер их не назвал. */
export function useUploadFormats(): { hint?: string; accept?: string } {
  const extensions = useAuth().uploadLimits?.uploadExtensions;
  if (!extensions) return {};
  return { hint: `${formatNames(extensions)}-архив`, accept: extensions.map((ext) => `.${ext}`).join(",") };
}
