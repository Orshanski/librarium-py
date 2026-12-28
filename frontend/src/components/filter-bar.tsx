import { useRef } from "react";
import { popupSurface } from "../theme";
import { useOutsidePress } from "../hooks/useOutsidePress";
import FilterChip from "./filter-chip";
import FilterOptionList from "./filter-option-list";
import type { FilterBarProps } from "./filter-options";
import ResetFiltersButton from "./reset-filters-button";
import { useFilterBar } from "./use-filter-bar";

export default function FilterBar(props: Readonly<FilterBarProps>) {
  const { filters, selected } = props;
  const { openKey, close, toggleList, toggleOption, clearFilter, clearAll, hasAnySelection, chipLabel } =
    useFilterBar(props);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useOutsidePress(openKey !== null, () => [dropdownRef.current], close);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        flexWrap: "wrap",
        position: "relative",
      }}
    >
      {filters.map((f) => {
        const isOpen = openKey === f.key;

        return (
          <div key={f.key} style={{ position: "relative" }} ref={isOpen ? dropdownRef : undefined}>
            <FilterChip
              label={chipLabel(f)}
              active={(selected[f.key] || []).length > 0}
              onClick={() => toggleList(f.key)}
              onClear={() => clearFilter(f.key)}
              style={{ padding: "5px 12px", transition: "background 0.15s, border-color 0.15s" }}
              iconStyle={{ marginLeft: 2 }}
            />

            {isOpen && (
              <div
                style={{
                  ...popupSurface,
                  position: "absolute",
                  top: "calc(100% + 4px)",
                  left: 0,
                  zIndex: 100,
                  borderRadius: 8,
                  width: 240,
                  maxHeight: 320,
                  display: "flex",
                  flexDirection: "column",
                }}
              >
                <FilterOptionList
                  options={f.options}
                  selected={selected[f.key] || []}
                  onToggle={(value) => toggleOption(f.key, value)}
                  onClose={close}
                />
              </div>
            )}
          </div>
        );
      })}

      {hasAnySelection && <ResetFiltersButton onClick={clearAll} style={{ padding: "5px 8px" }} />}
    </div>
  );
}
