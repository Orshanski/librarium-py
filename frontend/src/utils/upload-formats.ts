/** Расширение строчными буквами, без точки; пусто — у имени его нет. */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** «FB2, EPUB, PDF или ZIP»; на сервере то же пишет `book_formats.format_names`. */
export function formatNames(extensions: string[]): string {
  const names = extensions.map((ext) => ext.toUpperCase());
  return `${names.slice(0, -1).join(", ")} или ${names[names.length - 1]}`;
}
