import { useAuth } from "@/auth";
import { uploadTempFile, type UploadOptions, type UploadResponse } from "@/api/endpoints/upload";
import { TooLargeError } from "@/api/errors";
import { formatSize } from "@/utils/format-size";

/** Загрузка файла книги; файл больше предела, названного сервером, не отправляется. */
export function useTempUpload() {
  const { maxUploadSize } = useAuth();

  return async function upload(file: File, opts?: UploadOptions): Promise<UploadResponse> {
    if (maxUploadSize !== null && file.size > maxUploadSize) {
      throw new TooLargeError(
        413, `Файл слишком большой: ${formatSize(file.size)}, можно не больше ${formatSize(maxUploadSize)}`,
      );
    }
    return uploadTempFile(file, opts);
  };
}
