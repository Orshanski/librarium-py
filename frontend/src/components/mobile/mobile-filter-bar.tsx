import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { popupSurface } from "../../theme";
import { useOutsidePress } from "../../hooks/useOutsidePress";
import FilterChip from "../filter-chip";
import FilterOptionList from "../filter-option-list";
import type { FilterBarProps } from "../filter-options";
import ResetFiltersButton from "../reset-filters-button";
import { useFilterBar } from "../use-filter-bar";

export default function MobileFilterBar(props: Readonly<FilterBarProps>) {
  const { filters, selected } = props;
  const { openKey, close, toggleList, toggleOption, clearFilter, clearAll, hasAnySelection, chipLabel } =
    useFilterBar(props);
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useOutsidePress(
    openKey !== null,
    () => [dropdownRef.current, openKey ? triggerRefs.current[openKey] : null],
    close,
  );

  useEffect(() => {
    if (!openKey) {
      setDropdownStyle(null);
      return;
    }

    function updatePosition() {
      if (!openKey) return;
      const trigger = triggerRefs.current[openKey];
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const width = Math.min(globalThis.innerWidth - 16, 280);
      const maxLeft = Math.max(8, globalThis.innerWidth - width - 8);
      setDropdownStyle({
        ...popupSurface,
        position: "fixed",
        top: rect.bottom + 6,
        left: Math.min(Math.max(8, rect.left), maxLeft),
        width,
        maxHeight: 260,
        zIndex: 200,
        display: "flex",
        flexDirection: "column",
        borderRadius: 8,
      });
    }

    updatePosition();
    globalThis.addEventListener("resize", updatePosition);
    globalThis.addEventListener("scroll", updatePosition, true);
    return () => {
      globalThis.removeEventListener("resize", updatePosition);
      globalThis.removeEventListener("scroll", updatePosition, true);
    };
  }, [openKey]);

  return (
    <div style={{ position: "relative", flexShrink: 0 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        {filters.map((filter) => (
          <FilterChip
            key={filter.key}
            buttonRef={(node) => {
              triggerRefs.current[filter.key] = node;
            }}
            label={chipLabel(filter)}
            active={(selected[filter.key] || []).length > 0}
            onClick={() => toggleList(filter.key)}
            onClear={() => clearFilter(filter.key)}
            style={{ padding: "7px 12px", flexShrink: 0 }}
          />
        ))}

        {hasAnySelection && (
          <ResetFiltersButton onClick={clearAll} style={{ whiteSpace: "nowrap", flexShrink: 0 }} />
        )}
      </div>

      {openKey && dropdownStyle && createPortal(
        <div ref={dropdownRef} style={dropdownStyle}>
          <FilterOptionList
            key={openKey}
            options={filters.find((filter) => filter.key === openKey)?.options ?? []}
            selected={selected[openKey] || []}
            onToggle={(value) => toggleOption(openKey, value)}
            onClose={close}
          />
        </div>,
        document.body,
      )}
    </div>
  );
}
