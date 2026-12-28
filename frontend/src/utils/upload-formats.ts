/** Расширение строчными буквами, без точки; пусто — его нет, как у «.fb2». На сервере то же отвечает `book_formats.file_extension`. */
export function fileExtension(name: string): string {
  const visible = name.replace(/^\.+/, "");
  const dot = visible.lastIndexOf(".");
  return dot < 0 ? "" : visible.slice(dot + 1).toLowerCase();
}

/** Как формат называется на экране: «fb2» — «FB2»; на сервере то же отвечает `book_formats.format_code`. */
export function formatCode(extension: string): string {
  return extension.toUpperCase();
}

/** «FB2, EPUB, PDF или ZIP»; на сервере то же пишет `book_formats.format_names`. */
export function formatNames(extensions: string[]): string {
  const names = extensions.map(formatCode);
  return `${names.slice(0, -1).join(", ")} или ${names[names.length - 1]}`;
}
