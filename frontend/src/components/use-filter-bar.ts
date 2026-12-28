import { useState } from "react";
import { optVal, type FilterBarProps, type FilterConfig } from "./filter-options";

/** Что общего у панелей фильтров: какой список открыт, что выбрано и как подписаны кнопки. */
export function useFilterBar({ filters, selected, onSelectionChange, onClearAll }: Readonly<FilterBarProps>) {
  const [openKey, setOpenKey] = useState<string | null>(null);

  const close = () => setOpenKey(null);
  const toggleList = (key: string) => setOpenKey(openKey === key ? null : key);

  const selectedIn = (key: string) => selected[key] || [];
  const hasSelection = (key: string) => selectedIn(key).length > 0;

  function toggleOption(key: string, value: string) {
    const current = selectedIn(key);
    const next = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
    onSelectionChange(key, next);
  }

  function clearFilter(key: string) {
    onSelectionChange(key, []);
    close();
  }

  function clearAll() {
    onClearAll();
    close();
  }

  const hasAnySelection = filters.some((f) => hasSelection(f.key));

  function getLabel(filter: FilterConfig, value: string): string {
    const option = filter.options.find((o) => optVal(o) === value);
    return option?.name || value;
  }

  function chipLabel(filter: FilterConfig): string {
    if (!hasSelection(filter.key)) return filter.label;
    const values = selectedIn(filter.key);
    if (values.length === 1) return getLabel(filter, values[0]);
    if (values.length === 2) return values.map((v) => getLabel(filter, v)).join(", ");
    return `${values.length} выбрано`;
  }

  return {
    openKey, close, toggleList, toggleOption, clearFilter, clearAll, selectedIn, hasSelection, hasAnySelection, chipLabel,
  };
}
