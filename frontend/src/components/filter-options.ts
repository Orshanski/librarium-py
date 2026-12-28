export interface FilterOption {
  id?: number;
  name: string;
}

export interface FilterConfig {
  key: string;
  label: string;
  options: FilterOption[];
}

export interface FilterBarProps {
  filters: FilterConfig[];
  selected: Record<string, string[]>;
  onSelectionChange: (key: string, values: string[]) => void;
  // Обязателен: снимать фильтры по одному нельзя, см. комментарий в smart-filter-bar.
  onClearAll: () => void;
}

export function optVal(opt: FilterOption): string {
  return opt.id != null ? String(opt.id) : opt.name;
}
