const fold = (text: string) => text.toLowerCase().replace(/ё/g, "е");

/** Подходит ли строка списка к набранному; пустой ввод подходит ко всему. */
export function matchesTyped(name: string, typed: string): boolean {
  return fold(name).includes(fold(typed));
}
